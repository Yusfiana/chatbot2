require('dotenv').config(); // Load environment variables from .env file

const express = require("express");
const session = require("express-session");
const mongoose = require("mongoose");
const path = require('path');
const fs = require('fs');
const { Server } = require("socket.io");
const { createServer } = require("http");
const { Client, LocalAuth } = require("whatsapp-web.js");
const qrcode = require("qrcode");

const Menu = require("./models/Menu");
const AutoResponse = require("./models/autoresponse");
const authRoutes = require("./routes/auth");
const menuRoutes = require("./routes/menu");
const autoResponseRoutes = require("./routes/autoresponse");

const app = express();
const server = createServer(app);
const io = new Server(server);

mongoose.connect("mongodb://127.0.0.1:27017/whatsappbot")
  .then(() => console.log("Successfully connected to MongoDB"))
  .catch(err => {
    console.error("MongoDB connection error:", err.message);
    process.exit(1); // Exit the process with an error code
  });

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(
  session({
    secret: "yoursecretkey",
    resave: false,
    saveUninitialized: true,
  })
);

// Authentication middleware
function isAuthenticated(req, res, next) {
  if (req.session.user) {
    return next();
  }
  // For API requests, send a 401 Unauthorized error instead of redirecting.
  if (req.xhr || (req.headers.accept && req.headers.accept.includes('json'))) {
    return res.status(401).json({ success: false, message: 'Authentication required. Please log in again.' });
  }
  res.redirect('/login.html');
}

// Serve static files from the 'public' directory first
app.use(express.static("public"));

// Routes
app.use("/api/auth", authRoutes);
app.use("/api/menu", isAuthenticated, menuRoutes);
// IMPORTANT: Your menu routes in './routes/menu.js' must be updated.
// - The 'save' route should now expect a 'clientId' in the request body and save the menu against it.
// - The 'load' route should accept a 'clientId' as a query parameter (e.g., /api/menu/load?clientId=...) and fetch the menu for that specific client.
// - Your Menu model in Mongoose must have a 'clientId' field.
app.use("/api/autoresponse", isAuthenticated, autoResponseRoutes);

// App routes
app.get("/dashboard", isAuthenticated, (req, res) => {
  res.sendFile(__dirname + "/public/index.html");
});

app.get("/", (req, res) => {
  res.redirect("/dashboard");
});

// WhatsApp client
const clients = new Map(); // Map<string, { client: Client, ready: boolean, qr: string|null }>

// Store recent messages for each chat, keyed by clientId
const activeChats = new Map(); // Map<clientId, Map<chatId, messages[]>>

function addMessageToHistory(clientId, chatId, message) {
    if (!activeChats.has(clientId)) {
        activeChats.set(clientId, new Map());
    }
    const clientChats = activeChats.get(clientId);
    if (!clientChats.has(chatId)) {
        clientChats.set(chatId, []);
    }
    const chatHistory = clientChats.get(chatId);
    if (chatHistory) {
        chatHistory.push(message);
        // Keep history to a reasonable size, e.g., last 50 messages
        if (chatHistory.length > 50) {
            chatHistory.shift();
        }
    }
}

// Store user's current menu state, keyed by clientId
const userState = new Map(); // Map<clientId, Map<userKey, menuObject[]>> // Now a stack of menus

// --- PERBAIKAN PERFORMA: Cache untuk Menu dan Auto-Response ---
const masterMenuConfig = new Map(); // Map<clientId, menuObject>
const autoResponseConfig = new Map(); // Map<clientId, autoResponseObject[]>

io.on("connection", (socket) => {
  console.log("Client connected");

  // When a new admin connects, send them the recent chat history
  // This is a simple implementation. For a production app, you might want to fetch this from a database.
  const history = [];
  for (const [clientId, clientChats] of activeChats.entries()) {
    for (const [chatId, messages] of clientChats.entries()) {
        history.push({ clientId, chatId, messages });
    }
  }
  if (history.length > 0) {
    socket.emit('chat_history', history);
  }

  // --- PERBAIKAN: Muat ulang cache saat menu diperbarui dari dashboard ---
  socket.on('menu_saved', async ({ clientId }) => {
    console.log(`Reloading menu cache for ${clientId} due to dashboard update.`);
    const menu = await Menu.findOne({ clientId }).lean();
    if (menu) {
      masterMenuConfig.set(clientId, menu);
    }
    const autoResponses = await AutoResponse.find({ clientId }).lean();
    autoResponseConfig.set(clientId, autoResponses || []);
    console.log(`Cache reloaded for ${clientId}.`);
  });

  // --- Multi-Device Logic ---

  // Helper function to generate menu text
  const generateMenuText = (menu) => {
    if (!menu || !menu.header) return "Menu tidak valid.";

    let responseText = `${menu.header}\n\n`;
    menu.options.forEach((opt, idx) => {
      responseText += `${idx + 1}. ${opt.text}\n`;
    });

    responseText += `\n\n${menu.footer}`;
    return responseText.trim();
  };
  const setupMessageListener = (clientId, client) => {
    const sendMessageAndEmit = async (chatId, content) => {
        const clientData = clients.get(clientId);
        if (!clientData || !clientData.ready) return;
        try {
            const sentMessage = await client.sendMessage(chatId, content);
            if (sentMessage) {
                const messageData = {
                    from: sentMessage.from, to: sentMessage.to, body: sentMessage.body,
                    timestamp: sentMessage.timestamp, fromMe: sentMessage.fromMe
                };
                io.emit('wa_message', { clientId, ...messageData });
                addMessageToHistory(clientId, sentMessage.to, messageData);
            }
        } catch (e) {
            console.error("Failed to send or emit message:", e);
        }
    };

    client.on("message", async (msg) => {
      // Ignore messages from groups, we are building a 1-on-1 bot
      const chat = await msg.getChat();
      if (chat.isGroup) {
        return;
      }
      const messageData = { from: msg.from, to: msg.to, body: msg.body, timestamp: msg.timestamp, fromMe: msg.fromMe, clientId, type: msg.type };
      // Emit incoming message to all connected dashboards
      io.emit('wa_message', messageData);
      // Add to in-memory history
      addMessageToHistory(clientId, msg.from, messageData);

      const userInput = msg.body.trim().toLowerCase();
      
      // --- PERBAIKAN PERFORMA: Gunakan cache untuk Auto-Response ---
      const autoResponses = autoResponseConfig.get(clientId) || [];
      const matchedResponse = autoResponses.find(
        (ar) => ar.keyword.toLowerCase() === userInput
      );
      if (matchedResponse) {
          await sendMessageAndEmit(msg.from, matchedResponse.response);
          return; // Stop further processing if an auto-response is found
      }

      // --- Menu Logic ---
      const menu = masterMenuConfig.get(clientId);

      if (!menu || !menu.header) {
        // If a trigger word was used but no menu is set up, inform the user.
        if (["hi", "menu", "halo"].includes(userInput)) {
            await sendMessageAndEmit(msg.from, "Mohon maaf, menu saat ini belum dikonfigurasi.");
        }
        return; // No menu configured, stop processing.
      }


      if (!userState.has(clientId)) {
        userState.set(clientId, new Map());
      }
      const clientUserState = userState.get(clientId);

      const userKey = msg.from;
      let userMenuStack = clientUserState.get(userKey);
      let isNewSession = false;

      // Trigger words to start or restart the menu
      if (["hi", "menu", "halo", "00"].includes(userInput)) {
        const mainMenu = JSON.parse(JSON.stringify(menu));
        userMenuStack = [mainMenu]; // Reset stack with main menu
        clientUserState.set(userKey, userMenuStack);
        isNewSession = true;
        // Fallthrough to send the menu
      }
      
      // If there's no stack, user is not in a menu session.
      if (!userMenuStack || userMenuStack.length === 0) {
        // If user is not in a menu session, do nothing unless it's a trigger word.
        return;
      }

      const choice = parseInt(msg.body.trim(), 10);

      // If the user just triggered the menu, display it and stop.
      const currentUserMenu = userMenuStack[userMenuStack.length - 1];
      if (isNewSession) {
        await sendMessageAndEmit(msg.from, generateMenuText(currentUserMenu));
        return;
      }

      // Check if the input is a valid choice for the current menu
      if (!isNaN(choice) && choice > 0 && choice <= (currentUserMenu.options?.length ?? 0)) {
        // Valid choice, get the selected option
        const selectedOption = currentUserMenu.options[choice - 1];

        // --- FIX: Prioritize subMenu over response ---
        // If an option has a subMenu, always treat it as a sub-menu, even if a 'response' property still exists.
        if (selectedOption.subMenu) {
          // It's a sub-menu, update user state and send the new menu
          const subMenu = JSON.parse(JSON.stringify(selectedOption.subMenu));
          userMenuStack.push(subMenu); // Push new menu onto stack
          clientUserState.set(userKey, userMenuStack);
          
          await sendMessageAndEmit(msg.from, generateMenuText(subMenu));
          return;
        } else if (selectedOption.response) {
          // It's a leaf node with a response, send the response and end the session.
          // --- FIX: Don't delete the user state. Let them navigate back. ---
          await sendMessageAndEmit(msg.from, selectedOption.response || selectedOption.text);
          // clientUserState.delete(userKey); // End session
          // After sending the response, also send the current menu again as a reminder of their options.
          await sendMessageAndEmit(msg.from, `\n--- \n${generateMenuText(currentUserMenu)}`);
          return; // End processing for this message
        }
      } else if (choice === 0 && userMenuStack.length > 1) { // Handle "Back"
        userMenuStack.pop(); // Go back one level
        clientUserState.set(userKey, userMenuStack);
        const previousMenu = userMenuStack[userMenuStack.length - 1];
        await sendMessageAndEmit(msg.from, generateMenuText(previousMenu));
        return;
      } else {
        // Invalid choice, re-send the current menu as a reminder.
        // This block will now execute.
      }

      // If we are here, it means we need to display the current menu.
      // This happens on invalid input, or after choosing to go back to the main menu.
      await sendMessageAndEmit(msg.from, generateMenuText(clientUserState.get(userKey).slice(-1)[0]));
    });
  };

  const initializeClient = (clientId) => {
    if (clients.has(clientId)) return;

    console.log(`Initializing client for ID: ${clientId}`);
    const client = new Client({
        authStrategy: new LocalAuth({ clientId }),
        puppeteer: {
            headless: true,
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage', // More stable in Docker/limited environments
                '--no-first-run',
                '--no-zygote',
                '--disable-gpu', // Can help in environments without a dedicated GPU
                '--disable-extensions',
                '--disable-component-extensions-with-background-pages'
            ]
        }
    });

    const clientSession = { client, ready: false, qr: null };
    clients.set(clientId, clientSession);

    client.on('qr', (qr) => {
        console.log(`QR for ${clientId}`);
        qrcode.toDataURL(qr, (err, url) => {
            clientSession.qr = url;
            io.emit('qr', { clientId, qrUrl: url });
        });
    });

    client.on('ready', () => {
        console.log(`Client ${clientId} is ready!`);
        clientSession.ready = true;
        clientSession.qr = null;
        io.emit('ready', { clientId });

        // --- PERBAIKAN PERFORMA: Muat Menu dan Auto-Response ke cache saat bot siap ---
        console.log(`Loading menu and auto-responses into cache for ${clientId}`);
        Menu.findOne({ clientId }).lean().then(menu => {
          if (menu) masterMenuConfig.set(clientId, menu);
        });
        AutoResponse.find({ clientId }).lean().then(responses => {
          autoResponseConfig.set(clientId, responses || []);
        });

    });

    // Add this event listener for more detailed crash logs
    client.on('auth_failure', (msg) => {
        // Fired if session restore was unsuccessful
        console.error(`AUTHENTICATION FAILURE for ${clientId}:`, msg);
    });

    client.on('disconnected', (reason) => {
        console.log(`Client ${clientId} was disconnected. Reason:`, reason);
        // Clean up the old client instance
        client.destroy().catch(e => console.error(`Error destroying client ${clientId} on disconnect:`, e));
        clients.delete(clientId);
        io.emit('disconnected', { clientId, reason });
        // --- PERBAIKAN: Hapus dari cache saat bot terputus ---
        masterMenuConfig.delete(clientId);
        autoResponseConfig.delete(clientId);
        userState.delete(clientId);

        // Automatically try to reconnect, unless the reason is "LOGGED_OUT"
        if (reason !== 'LOGGED_OUT') {
            console.log(`Attempting to reconnect client ${clientId}...`);
            setTimeout(() => initializeClient(clientId), 5000); // Wait 5 seconds before reconnecting
        }
    });

    setupMessageListener(clientId, client);

    client.initialize().catch(err => {
        console.error(`Error initializing client ${clientId}:`, err);
        clients.delete(clientId);
        io.emit('disconnected', { clientId, reason: 'Initialization failed' });
    });

    io.emit('client_status', { clientId, status: 'initializing' });
  };

  socket.on("get_clients", () => {
    const sessionDir = '.wwebjs_auth';
    let clientIds = [];
    if (fs.existsSync(sessionDir)) {
        clientIds = fs.readdirSync(sessionDir)
            .filter(f => fs.statSync(`${sessionDir}/${f}`).isDirectory() && f.startsWith('session-'))
            .map(dirName => dirName.substring('session-'.length));
    }
    const clientList = clientIds.map(id => {
        const session = clients.get(id);
        return { id, ready: !!(session && session.ready) };
    });
    socket.emit('client_list', clientList);
  });

  socket.on("start-bot", ({ clientId }) => {
    if (!clientId) return;
    initializeClient(clientId);
  });

  socket.on("add-device", ({ clientId }) => {
    if (!clientId) return;
    const sessionDir = '.wwebjs_auth';
    const sessionPath = path.join(__dirname, sessionDir, `session-${clientId}`);

    if (!fs.existsSync(sessionDir)) {
        fs.mkdirSync(sessionDir);
    }

    if (!fs.existsSync(sessionPath)) {
        fs.mkdirSync(sessionPath, { recursive: true });
        console.log(`Created session folder for new device: ${clientId}`);
        io.emit('device_added', { id: clientId, ready: false });
    }
  });

  socket.on("reset-session", async ({ clientId }) => {
    console.log(`Request to reset session for device: ${clientId}`);
    const session = clients.get(clientId);
    if (session && session.client) {
        // Destroy the active client instance.
        await session.client.destroy().catch(e => console.error(`Error destroying client ${clientId} during reset:`, e));
        // The 'disconnected' event handler for the client will clean up the `clients` map.
    }

    // Delete the session folder
    const sessionPath = path.join(__dirname, '.wwebjs_auth', `session-${clientId}`);
    if (fs.existsSync(sessionPath)) {
        fs.rmSync(sessionPath, { recursive: true, force: true });
        console.log(`Session folder for ${clientId} deleted for reset.`);
    }

    // Re-create the empty session folder so the device still appears in the list on refresh
    fs.mkdirSync(sessionPath, { recursive: true });

    // Notify the UI that the client is disconnected and the card should be reset.
    io.emit('disconnected', { clientId, reason: 'Session Reset' });
  });

  socket.on("stop-bot", ({ clientId }) => {
    const session = clients.get(clientId);
    if (session && session.client) {
      session.client.destroy().catch(() => {});
    }
  });

  socket.on("logout-wa", async ({ clientId }) => {
    const session = clients.get(clientId);
    if (session && session.client) {
      await session.client.logout().catch((e) => console.error(`Error logging out client ${clientId}:`, e));
    }
  });

  socket.on("delete-device", async ({ clientId }) => {
    console.log(`Request to delete device: ${clientId}`);
    const session = clients.get(clientId);
    if (session && session.client) {
        // Only attempt to log out if the browser is still connected.
        if (session.client.pupBrowser && session.client.pupBrowser.isConnected()) {
            await session.client.logout().catch(e => console.error(`Error logging out client ${clientId} during deletion:`, e.message));
        }
    }

    // The session folder is located inside .wwebjs_auth as session-<clientId>
    const sessionPath = path.join(__dirname, '.wwebjs_auth', `session-${clientId}`);
    if (fs.existsSync(sessionPath)) {
        fs.rmSync(sessionPath, { recursive: true, force: true });
        console.log(`Session folder for ${clientId} deleted.`);
    }

    // Delete associated data from MongoDB
    try {
        await Menu.deleteMany({ clientId: clientId });
        console.log(`Deleted menu data for device: ${clientId}`);
        await AutoResponse.deleteMany({ clientId: clientId });
        console.log(`Deleted auto-response data for device: ${clientId}`);
    } catch (dbError) {
        console.error(`Error deleting database entries for ${clientId}:`, dbError);
    }

    io.emit('device_deleted', { clientId });
  });

  socket.on('send_wa_message', async ({ clientId, chatId, message }) => {
    const session = clients.get(clientId);
    if (session && session.ready) {
        try {
            const sentMessage = await session.client.sendMessage(chatId, message);
            if (sentMessage) {
                const messageData = {
                    from: sentMessage.from, to: sentMessage.to, body: sentMessage.body,
                    timestamp: sentMessage.timestamp, fromMe: sentMessage.fromMe,
                    type: sentMessage.type
                };
                // Emit to all dashboards to update UI
                io.emit('wa_message', { clientId, ...messageData });
                // Add to in-memory history
                addMessageToHistory(clientId, sentMessage.to, messageData);
            }
        } catch (e) {
            console.error(`Error sending message from dashboard for ${clientId}:`, e);
            socket.emit('notification', { message: `Failed to send message to ${chatId}.`, isError: true });
        }
    } else {
        socket.emit('notification', { message: `Client ${clientId} is not ready.`, isError: true });
    }
  });
});

server.listen(3000, () =>
  console.log("🌐 Server running at http://localhost:3000")
);
