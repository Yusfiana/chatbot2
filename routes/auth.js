const express = require("express");
const router = express.Router();
const Admin = require('../models/Admin'); // Import the Admin model

// Dummy login
router.post("/login", async (req, res) => {
  const { username, password } = req.body;

  try {
    // Find admin user in the database (case-insensitive)
    const adminUser = await Admin.findOne({ username: username.toLowerCase() });

    if (!adminUser) {
      return res.json({ success: false, message: "Invalid credentials" });
    }

    // Compare submitted password with the hashed password in the database
    const isMatch = await adminUser.comparePassword(password);

    if (isMatch) {
      req.session.user = { username: adminUser.username };
      res.json({ success: true });
    } else {
      res.json({ success: false, message: "Invalid credentials" });
    }
  } catch (error) {
    console.error("Login error:", error);
    res.status(500).json({ success: false, message: "An internal server error occurred." });
  }
});

router.post("/logout", (req, res) => {
  req.session.destroy(err => {
    if (err) {
      // Log the error but still attempt to clear cookie and respond
      console.error("Session destruction error:", err);
      return res.status(500).json({ success: false, message: 'Could not log out.' });
    }
    res.clearCookie('connect.sid'); // The default session cookie name
    res.json({ success: true, message: "Logged out successfully." });
  });
});

module.exports = router;
