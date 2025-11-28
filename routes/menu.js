const express = require("express");
const router = express.Router();
const Menu = require("../models/Menu");

/**
 * @route   GET /api/menu/load
 * @desc    Load the main menu configuration
 */
router.get("/load", async (req, res) => {
  const { clientId } = req.query;
  if (!clientId) {
    return res.status(400).json({ success: false, message: "clientId is required." });
  }
  try {
    let menu = await Menu.findOne({ clientId: clientId });
    if (!menu) {
      // Return a default empty menu for this client, but don't save it yet.
      return res.json({
        success: true,
        menu: {
          header: `Selamat Datang (${clientId})`,
          footer: "Ketik 0 untuk kembali, 00 untuk ke menu utama.",
          options: [],
        },
      });
    }
    res.json({ success: true, menu });
  } catch (err) {
    console.error("Error loading menu:", err);
    res.status(500).json({
      success: false,
      message: "Server error while loading menu.",
    });
  }
});

/**
 * @route   POST /api/menu/save
 * @desc    Save (update/create) the main menu configuration
 */
router.post("/save", async (req, res) => {
  try {
    const { clientId, menu } = req.body;
    if (!clientId) {
        return res.status(400).json({ success: false, message: "clientId is required." });
    }

    // To definitively solve issues with subdocument updates (like deletions not persisting),
    // we will sanitize the incoming menu data. This process creates a new, clean object
    // structure without any of Mongoose's internal properties (like `_id` on subdocuments),
    // forcing Mongoose to treat the `options` array as entirely new.
    const sanitizeMenu = (menuData) => {
        const cleanOptions = (options) => {
            if (!options || !Array.isArray(options)) return [];
            return options.map(opt => {
                const newOpt = { text: opt.text };
                
                // Valid submenu hanya jika ada header dan options
                const hasValidSubMenu =
                    opt.subMenu && typeof opt.subMenu === 'object'; // Anggap valid jika objek subMenu ada

                if (hasValidSubMenu) {
                    newOpt.subMenu = {
                        header: opt.subMenu.header,
                        footer: "Ketik 0 untuk kembali, 00 untuk ke menu utama.", // Default footer
                        options: cleanOptions(opt.subMenu.options) // Recursive call
                    };
                } else {
                    newOpt.response = opt.response || "";
                    // Explicitly set subMenu to null if it's not valid.
                    // This prevents empty {} objects from being saved.
                    newOpt.subMenu = null;
                }

                return newOpt;
            });
        };

        return {
            clientId: menuData.clientId,
            header: menuData.header,
            footer: "Ketik 0 untuk kembali, 00 untuk ke menu utama.", // Default footer
            options: cleanOptions(menuData.options)
        };
    };

    // Sanitize the incoming data first. This is the single source of truth.
    const sanitizedData = sanitizeMenu({ clientId, ...menu });

    let existingMenu = await Menu.findOne({ clientId: clientId });
    let updatedMenu;

    if (existingMenu) {
      // If a menu exists, explicitly replace its properties.
      // CRITICAL: Directly assigning the 'options' array is key to forcing Mongoose
      // to recognize changes (like deletions) within the nested structure.
      existingMenu.header = sanitizedData.header;
      existingMenu.footer = sanitizedData.footer;
      existingMenu.options = sanitizedData.options; // This ensures deletions are saved.
      updatedMenu = await existingMenu.save();
    } else {
      // If no menu exists, create a new one.
      updatedMenu = await Menu.create(sanitizedData);
    }

    res.json({
      success: true,
      message: "Menu saved successfully.",
      menu: updatedMenu,
    });
  } catch (err) {
    console.error("Error saving menu:", err);
    res.status(500).json({
      success: false,
      message: "Server error while saving menu.",
    });
  }
});

/**
 * @route   DELETE /api/menu/option/:id
 * @desc    Delete a single option by its subdocument _id
 */
router.delete("/option/:id", async (req, res) => {
  try {
    const optionId = req.params.id;

    const updatedMenu = await Menu.findOneAndUpdate(
      {},
      { $pull: { options: { _id: optionId } } },
      { new: true }
    );

    if (!updatedMenu) {
      return res.status(404).json({ success: false, message: "Menu not found" });
    }

    res.json({ success: true, message: "Option deleted", menu: updatedMenu });
  } catch (err) {
    console.error("Error deleting option:", err);
    res.status(500).json({
      success: false,
      message: "Server error while deleting option.",
    });
  }
});

/**
 * @route   DELETE /api/menu/clear
 * @desc    Delete the entire menu
 */
router.delete("/clear", async (req, res) => {
  try {
    await Menu.deleteMany({});
    res.json({ success: true, message: "Menu cleared successfully." });
  } catch (err) {
    console.error("Error clearing menu:", err);
    res.status(500).json({
      success: false,
      message: "Server error while clearing menu.",
    });
  }
});

module.exports = router;
