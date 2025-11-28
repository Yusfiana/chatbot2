const mongoose = require('mongoose');
const bcrypt = require('bcrypt');

const SALT_WORK_FACTOR = 10;

const AdminSchema = new mongoose.Schema({
    username: { 
        type: String, 
        required: true, 
        index: { unique: true },
        lowercase: true,
        trim: true 
    },
    password: { type: String, required: true }
});

// Pre-save hook to hash the password before saving
AdminSchema.pre('save', function(next) {
    const admin = this;

    // only hash the password if it has been modified (or is new)
    if (!admin.isModified('password')) return next();

    // generate a salt
    bcrypt.genSalt(SALT_WORK_FACTOR, (err, salt) => {
        if (err) return next(err);

        // hash the password using our new salt
        bcrypt.hash(admin.password, salt, (err, hash) => {
            if (err) return next(err);
            // override the cleartext password with the hashed one
            admin.password = hash;
            next();
        });
    });
});

// Method to compare password for login
AdminSchema.methods.comparePassword = function(candidatePassword) {
    return bcrypt.compare(candidatePassword, this.password);
};

module.exports = mongoose.model('Admin', AdminSchema);