const express = require("express");
const router = express.Router();
const AutoResponse = require("../models/autoresponse");

// Get all auto-responses
router.get("/", async (req, res) => {
  try {
    const responses = await AutoResponse.find({}).sort({ keyword: 1 });
    res.json({ success: true, responses: responses });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Add a new auto-response
router.post("/", async (req, res) => {
  try {
    const { keyword, response } = req.body;
    if (!keyword || !response) {
      return res.status(400).json({ success: false, message: "Keyword and response are required." });
    }
    const newAutoResponse = new AutoResponse({ keyword, response });
    await newAutoResponse.save();
    res.json({ success: true, response: newAutoResponse, message: "Auto-response added successfully." });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(400).json({ success: false, message: `Keyword '${err.keyValue.keyword}' already exists.` });
    }
    res.status(500).json({ success: false, message: err.message });
  }
});

// Edit an existing auto-response
router.put("/:id", async (req, res) => {
  try {
    const { keyword, response } = req.body;
    if (!keyword || !response) {
      return res.status(400).json({ success: false, message: "Keyword and response are required." });
    }
    const updated = await AutoResponse.findByIdAndUpdate(
      req.params.id,
      { keyword, response },
      { new: true, runValidators: true }
    );
    if (!updated) {
      return res.status(404).json({ success: false, message: "Auto-response not found." });
    }
    res.json({ success: true, response: updated, message: "Auto-response updated successfully." });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(400).json({ success: false, message: `Keyword '${err.keyValue.keyword}' already exists.` });
    }
    res.status(500).json({ success: false, message: err.message });
  }
});

// Delete an auto-response
router.delete("/:id", async (req, res) => {
  try {
    const deleted = await AutoResponse.findByIdAndDelete(req.params.id);
    if (!deleted) {
      return res.status(404).json({ success: false, message: "Auto-response not found." });
    }
    res.json({ success: true, message: "Auto-response deleted successfully." });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;