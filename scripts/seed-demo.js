import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { hashPassword } from '../src/auth.js';

if (process.env.NODE_ENV === 'production') {
  throw new Error('Demo accounts cannot be seeded in production');
}

const prisma = new PrismaClient();
const passwordHash = await hashPassword(process.env.DEMO_PASSWORD || 'local-demo-change-this');
const demoAccounts = [
  { email: 'customer@tomato.local', role: 'CUSTOMER' },
  { email: 'restaurant@tomato.local', role: 'RESTAURANT' },
  { email: 'rider@tomato.local', role: 'RIDER' },
  { email: 'admin@tomato.local', role: 'ADMIN' },
];

try {
  for (const account of demoAccounts) {
    const user = await prisma.user.upsert({
      where: { email: account.email },
      update: { passwordHash, role: account.role },
      create: { ...account, passwordHash },
    });
    if (user.role === 'RESTAURANT') {
      await prisma.restaurant.upsert({
        where: { id: user.id },
        update: {},
        create: { id: user.id, latitude: 31.25, longitude: 75.7 },
      });
    }
    if (user.role === 'RIDER') {
      await prisma.rider.upsert({
        where: { id: user.id },
        update: {},
        create: { id: user.id, capacity: 2 },
      });
    }
  }
  console.log('Created or updated four local demo actors.');
} finally {
  await prisma.$disconnect();
}
