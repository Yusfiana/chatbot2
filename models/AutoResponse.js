const mongoose = require("mongoose");

const autoResponseSchema = new mongoose.Schema({
  keyword: {
    type: String,
    required: true,
    unique: true,
    trim: true,
  },
  response: {
    type: String,
    required: true,
  },
});

module.exports = mongoose.model("AutoResponse", autoResponseSchema);