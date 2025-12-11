import mongoose from "mongoose";

const userSchema = new mongoose.Schema({
  name: { 
    type: String, 
    required: [true, 'Name is required'],
    trim: true
  },
  email: { 
    type: String, 
    unique: true, 
    required: [true, 'Email is required'],
    lowercase: true, // Automatically convert to lowercase
    trim: true,
    index: true // Add index for faster queries
  },
  password: { 
    type: String, 
    required: [true, 'Password is required']
  },
  phone: { 
    type: String,
    trim: true
  },
  resetPasswordToken: { type: String },
  resetPasswordExpire: { type: Date },
  isVerified: { type: Boolean, default: false },
  verifyEmailToken: { type: String },
  verifyEmailExpire: { type: Date },
  expoPushToken: { type: String },
  pushTokenUpdatedAt: { type: Date },
  notificationsEnabled: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now }
});

// Add a pre-save hook to ensure email is lowercase
userSchema.pre('save', function(next) {
  if (this.email) {
    this.email = this.email.toLowerCase().trim();
  }
  next();
});

// Add a method to check if email exists (case-insensitive)
userSchema.statics.emailExists = async function(email) {
  const normalizedEmail = email.toLowerCase().trim();
  const user = await this.findOne({ email: normalizedEmail });
  return !!user;
};

export default mongoose.model("User", userSchema);