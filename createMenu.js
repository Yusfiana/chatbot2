// This is a script to create or update a menu for a specific client.
// Run it from your terminal with: node createMenu.js

require('dotenv').config();
const mongoose = require('mongoose');
const readline = require('readline');
const Menu = require('./models/Menu');

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

const MONGODB_URI = "mongodb://127.0.0.1:27017/whatsappbot";

// --- Define your default menu structure here ---
const defaultMenu = {
  header: "🤖 Selamat datang di Layanan Otomatis Kami!",
  footer: "Ketik 0 untuk kembali, 00 untuk ke menu utama.",
  options: [
    {
      text: "Informasi Produk",
      subMenu: {
        header: "Pilih Kategori Produk",
        footer: "Ketik 0 untuk kembali, 00 untuk ke menu utama.",
        options: [
          {
            text: "Produk A",
            response: "Ini adalah informasi detail mengenai Produk A."
          },
          {
            text: "Produk B",
            response: "Ini adalah informasi detail mengenai Produk B."
          }
        ]
      }
    },
    {
      text: "Hubungi Customer Service",
      response: "Silakan tunggu, Anda akan segera dihubungkan dengan customer service kami."
    },
    {
      text: "Cek Status Pesanan",
      response: "Untuk mengecek status pesanan, silakan berikan nomor pesanan Anda."
    }
  ]
};

async function createOrUpdateMenu() {
  try {
    await mongoose.connect(MONGODB_URI);
    console.log('✅ Successfully connected to MongoDB.');

    rl.question('Enter the clientId for the menu (e.g., client1): ', async (clientId) => {
      // --- PERBAIKAN: Validasi input clientId ---
      if (!clientId) {
        console.log('❌ ClientID cannot be empty.');
        rl.close();
        await mongoose.disconnect();
        return;
      }

      try {
        const menuData = { clientId, ...defaultMenu };
        await Menu.updateOne({ clientId: clientId }, menuData, { upsert: true, runValidators: true });
        console.log(`✅ Successfully created/updated menu for clientId: '${clientId}'.`);
      } catch (dbError) {
        console.error('❌ Error creating/updating menu:', dbError.message);
      } finally {
        rl.close();
        await mongoose.disconnect();
        console.log('🔌 Disconnected from MongoDB.');
      }
    });
  } catch (connectError) {
    console.error('❌ MongoDB connection error:', connectError.message);
    process.exit(1);
  }
}

createOrUpdateMenu();