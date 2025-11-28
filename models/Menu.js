const mongoose = require("mongoose");

// Define OptionSchema as a placeholder first
const OptionSchema = new mongoose.Schema();

// Then add the fields, including the recursive reference
OptionSchema.add({
    text: String,
    response: String,
    subMenu: {
        header: String,
        footer: String,
        // Reference OptionSchema recursively
        options: [OptionSchema]
    }
});

const MenuSchema = new mongoose.Schema({
    clientId: {
        type: String,
        required: true,
        unique: true
    },
    header: String,
    footer: String,
    options: [OptionSchema]
});

module.exports = mongoose.model("Menu", MenuSchema);
