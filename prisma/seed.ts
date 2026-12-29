import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

const miners = [
  { id: 'starter', name: 'Стартовый майнер', powerGh: 50, dailyIncome: 0.00175, priceGram: 0.5, priceStars: 33, lifetimeDays: 365, tier: 'starter' },
  { id: 'mini', name: 'Майнер Mini', powerGh: 100, dailyIncome: 0.0035, priceGram: 1.0, priceStars: 60, lifetimeDays: 365, tier: 'mini' },
  { id: 'pro', name: 'Майнер Pro', powerGh: 300, dailyIncome: 0.0105, priceGram: 3.0, priceStars: 169, lifetimeDays: 365, tier: 'pro' },
  { id: 'ultra', name: 'Майнер Ultra', powerGh: 500, dailyIncome: 0.0175, priceGram: 5.0, priceStars: 280, lifetimeDays: 365, tier: 'ultra' },
  { id: 'giga', name: 'Майнер Giga', powerGh: 2000, dailyIncome: 0.07, priceGram: 20.0, priceStars: 1096, lifetimeDays: 365, tier: 'giga' },
  { id: 'tera', name: 'Майнер Tera', powerGh: 5000, dailyIncome: 0.175, priceGram: 50, priceStars: 2740, lifetimeDays: 365, tier: 'tera' },
    { id: 'peta', name: 'Майнер Peta', powerGh: 10000, dailyIncome: 0.35, priceGram: 100, priceStars: 5480, lifetimeDays: 365, tier: 'peta' },
    { id: 'exa', name: 'Майнер Exa', powerGh: 20000, dailyIncome: 0.7, priceGram: 200, priceStars: 10960, lifetimeDays: 365, tier: 'exa' },
  ]

async function main() {
  for (const m of miners) {
    await prisma.miner.upsert({
      where: { id: m.id },
      update: m,
      create: m,
    })
  }
  console.log('Miners seeded')
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect())
