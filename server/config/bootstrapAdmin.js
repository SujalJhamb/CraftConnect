import bcrypt from 'bcryptjs';
import User from '../models/User.js';

const bootstrapAdmin = async () => {
  const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;

  if (!email || !password) {
    console.warn('Admin bootstrap skipped: configure BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD.');
    return;
  }

  if (password.length < 16) {
    throw new Error('BOOTSTRAP_ADMIN_PASSWORD must be at least 16 characters.');
  }

  if (await User.exists({ isAdmin: true })) {
    return;
  }

  if (await User.exists({ email })) {
    console.warn('Admin bootstrap skipped: the configured email already belongs to a non-admin account.');
    return;
  }

  const passwordHash = await bcrypt.hash(password, 12);
  await User.create({
    name: 'Admin',
    email,
    password: passwordHash,
    isAdmin: true,
  });

  console.log('Initial admin account created from bootstrap settings.');
};

export default bootstrapAdmin;
