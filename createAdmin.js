// This is a one-time script to create your first admin user.
// Run it from your terminal with: node createAdmin.js

require('dotenv').config();
const mongoose = require('mongoose');
const Admin = require('./models/Admin');
const readline = require('readline');

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

const MONGODB_URI = "mongodb://127.0.0.1:27017/whatsappbot";

async function createAdmin() {
  try {
    await mongoose.connect(MONGODB_URI);
    console.log('Successfully connected to MongoDB.');

    rl.question('Enter username for the new admin: ', (username) => {
      rl.question('Enter password for the new admin: ', async (password) => {
        if (!username || !password) {
          console.log('Username and password cannot be empty.');
          rl.close();
          await mongoose.disconnect();
          return;
        }

        try {
          const existingAdmin = await Admin.findOne({ username: username.toLowerCase() });
          if (existingAdmin) {
            console.log(`Admin user with username '${username}' already exists.`);
          } else {
            const newAdmin = new Admin({ username, password });
            await newAdmin.save();
            console.log(`✅ Successfully created admin user: '${username}'. The password has been securely hashed.`);
          }
        } catch (dbError) {
          console.error('Error creating admin user:', dbError.message);
        } finally {
          rl.close();
          await mongoose.disconnect();
          console.log('Disconnected from MongoDB.');
        }
      });
    });

  } catch (connectError) {
    console.error('MongoDB connection error:', connectError.message);
    process.exit(1);
  }
}

createAdmin();