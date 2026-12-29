import Fastify from 'fastify'
import cors from '@fastify/cors'
import { PrismaClient } from '@prisma/client'
import { randomBytes } from 'crypto'

const prisma = new PrismaClient()
const app = Fastify({ logger: true })

await app.register(cors, { origin: true })

function genReferralCode() {
  return randomBytes(4).toString('hex')
}

async function getOrCreateUser(telegramId: string, username?: string, firstName?: string) {
  let user = await prisma.user.findUnique({
    where: { telegramId },
    include: {
      miners: { include: { miner: true }, where: { isActive: true } },
    },
  })

  if (!user) {
    user = await prisma.user.create({
      data: {
        telegramId,
        username,
        firstName,
        referralCode: genReferralCode(),
        balanceGram: 1.0,
      },
      include: {
        miners: { include: { miner: true }, where: { isActive: true } },
      },
    })
  }

  return user
}

function calcPowerAndIncome(miners: any[]) {
  let power = 0
  let income = 0
  for (const um of miners) {
    if (um.isActive && new Date(um.expiresAt) > new Date()) {
      power += um.miner.powerGh
      income += um.miner.dailyIncome
    }
  }
  return { power, income }
}

// Получить пользователя
app.get('/api/me', async (req) => {
  const q = req.query as any
  const telegramId = q.telegramId || 'dev-user-1'
  const user = await getOrCreateUser(telegramId, q.username, q.firstName)
  const { power, income } = calcPowerAndIncome(user.miners)

  return {
    id: user.id,
    telegramId: user.telegramId,
    username: user.username,
    firstName: user.firstName,
    balanceGram: user.balanceGram,
    totalEarned: user.totalEarned,
    totalDeposited: user.totalDeposited,
    totalWithdrawn: user.totalWithdrawn,
    referralCode: user.referralCode,
    checkinStreak: user.checkinStreak,
    lastCheckin: user.lastCheckin,
    powerGh: power,
    dailyIncome: income,
    miners: user.miners.map((um) => ({
      id: um.id,
      minerId: um.minerId,
      name: um.miner.name,
      powerGh: um.miner.powerGh,
      dailyIncome: um.miner.dailyIncome,
      slot: um.slot,
      expiresAt: um.expiresAt,
      isActive: um.isActive,
    })),
  }
})

// Каталог майнеров
app.get('/api/miners', async () => {
  return prisma.miner.findMany({ orderBy: { powerGh: 'asc' } })
})

// Купить майнер
app.post('/api/miners/buy', async (req, reply) => {
  const body = req.body as any
  const telegramId = body.telegramId || 'dev-user-1'
  const minerId = body.minerId

  if (!minerId) {
    return reply.code(400).send({ error: 'minerId required' })
  }

  const user = await getOrCreateUser(telegramId)
  const miner = await prisma.miner.findUnique({ where: { id: minerId } })

  if (!miner) {
    return reply.code(404).send({ error: 'Miner not found' })
  }

  if (user.balanceGram < miner.priceGram) {
    return reply.code(400).send({ error: 'Недостаточно GRAM', balance: user.balanceGram })
  }

  const expiresAt = new Date()
  expiresAt.setDate(expiresAt.getDate() + miner.lifetimeDays)

  const [updatedUser, userMiner] = await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: { balanceGram: { decrement: miner.priceGram } },
    }),
    prisma.userMiner.create({
      data: {
        userId: user.id,
        minerId: miner.id,
        expiresAt,
        isActive: true,
      },
      include: { miner: true },
    }),
    prisma.transaction.create({
      data: {
        userId: user.id,
        type: 'buy_miner',
        amount: -miner.priceGram,
        meta: JSON.stringify({ minerId: miner.id, name: miner.name }),
      },
    }),
  ])

  return {
    success: true,
    balanceGram: updatedUser.balanceGram,
    miner: {
      id: userMiner.id,
      minerId: userMiner.minerId,
      name: userMiner.miner.name,
      powerGh: userMiner.miner.powerGh,
      dailyIncome: userMiner.miner.dailyIncome,
      expiresAt: userMiner.expiresAt,
    },
  }
})

// Забрать доход (автоначисление по времени)
app.post('/api/income/claim', async (req, reply) => {
  const body = req.body as any
  const telegramId = body.telegramId || 'dev-user-1'

  const user = await getOrCreateUser(telegramId)
  const fullUser = await prisma.user.findUnique({
    where: { id: user.id },
    include: { miners: { include: { miner: true }, where: { isActive: true } } },
  })

  if (!fullUser) return reply.code(404).send({ error: 'User not found' })

  const { income } = calcPowerAndIncome(fullUser.miners)
  if (income <= 0) {
    return reply.code(400).send({ error: 'Нет активного дохода' })
  }

  const now = new Date()
  const lastClaim = fullUser.lastCheckin || fullUser.createdAt || now
  const hoursPassed = (now.getTime() - new Date(lastClaim).getTime()) / (1000 * 60 * 60)
  
  const earnedAmount = (income / 24) * Math.min(hoursPassed, 24)

  if (earnedAmount < 0.000001) {
    return reply.code(400).send({ error: 'Слишком мало для вывода', earned: earnedAmount })
  }

  const updated = await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: {
        balanceGram: { increment: earnedAmount },
        totalEarned: { increment: earnedAmount },
        lastCheckin: now,
      },
    }),
    prisma.transaction.create({
      data: {
        userId: user.id,
        type: 'claim_income',
        amount: earnedAmount,
      },
    }),
  ])

  return {
    success: true,
    claimed: earnedAmount,
    balanceGram: updated[0].balanceGram,
    hoursPassed: Math.round(hoursPassed * 100) / 100,
  }
})

// Ежедневная отметка
app.post('/api/tasks/checkin', async (req, reply) => {
  const body = req.body as any
  const telegramId = body.telegramId || 'dev-user-1'

  const user = await getOrCreateUser(telegramId)
  const now = new Date()
  const last = user.lastCheckin ? new Date(user.lastCheckin) : null

  if (last) {
    const diffHours = (now.getTime() - last.getTime()) / (1000 * 60 * 60)
    if (diffHours < 20) {
      return reply.code(400).send({ error: 'Уже отмечались сегодня', nextIn: Math.ceil(24 - diffHours) + 'ч' })
    }
  }

  const streak = last && (now.getTime() - last.getTime()) / (1000 * 60 * 60) < 48
    ? user.checkinStreak + 1
    : 1

  const rewards = [1, 1.5, 2, 2.5, 3, 4, 5]
  const rewardGh = rewards[Math.min(streak - 1, 6)]

  await prisma.user.update({
    where: { id: user.id },
    data: {
      lastCheckin: now,
      checkinStreak: streak,
    },
  })

  return {
    success: true,
    streak,
    rewardGh,
    message: `День ${streak}! +${rewardGh} GH/s`,
  }
})

// Health
app.get('/api/health', async () => ({ ok: true }))

const port = Number(process.env.PORT) || 3001
app.listen({ port, host: '0.0.0.0' }).then(() => {
  console.log(`Backend running on http://localhost:${port}`)
})

// Выигрыш с колеса
app.post('/api/wheel/win', async (req, reply) => {
  const body = req.body as any
  const telegramId = body.telegramId || 'dev-user-1'
  const amount = body.amount || 0

  if (amount <= 0 || amount > 0.1) {
    return reply.code(400).send({ error: 'Invalid amount' })
  }

  const user = await getOrCreateUser(telegramId)

  const updated = await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: {
        balanceGram: { increment: amount },
        totalEarned: { increment: amount },
      },
    }),
    prisma.transaction.create({
      data: {
        userId: user.id,
        type: 'wheel_win',
        amount,
      },
    }),
  ])

  return {
    success: true,
    won: amount,
    balanceGram: updated[0].balanceGram,
  }
})
