import './env.js';
import mongoose from 'mongoose';

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/oneshot';

const StatsSchema = new mongoose.Schema({
  kills: { type: Number, default: 0 },
  deaths: { type: Number, default: 0 },
  wins: { type: Number, default: 0 },
  losses: { type: Number, default: 0 },
  playtimeSeconds: { type: Number, default: 0 },
  shotsFired: { type: Number, default: 0 },
  shotsHit: { type: Number, default: 0 },
  headshots: { type: Number, default: 0 },
}, { _id: false });

const UserSchema = new mongoose.Schema({
  googleId: { type: String, required: true, unique: true, index: true },
  email: { type: String, required: true, unique: true },
  username: { type: String, required: true },
  createdAt: { type: Date, default: Date.now },
  stats: { type: StatsSchema, default: () => ({}) },
  coins: { type: Number, default: 500 },
  purchasedSkins: { type: [String], default: ['default'] },
  avatar: { type: String, default: 'bottts' }
});

export const User = mongoose.model('User', UserSchema);

export async function initDb(): Promise<void> {
  console.log('[db] Connecting to MongoDB...');
  await mongoose.connect(MONGODB_URI);
  console.log('[db] Connected to MongoDB successfully');
}

const STAT_MAPPING: Record<string, string> = {
  kills: 'stats.kills',
  deaths: 'stats.deaths',
  wins: 'stats.wins',
  losses: 'stats.losses',
  shots_fired: 'stats.shotsFired',
  shots_hit: 'stats.shotsHit',
  headshots: 'stats.headshots',
};

export async function incrementPlayerStat(
  username: string,
  statName: string,
  amount = 1
): Promise<void> {
  try {
    const mongoField = STAT_MAPPING[statName];
    if (!mongoField) {
      console.warn(`[db] Unknown statistic name requested: ${statName}`);
      return;
    }
    await User.updateOne(
      { username },
      { $inc: { [mongoField]: amount } }
    );
  } catch (err) {
    console.error(`[db] Failed to increment stat ${statName} for user ${username}:`, err);
  }
}

export async function addPlayerCoins(
  username: string,
  amount: number
): Promise<void> {
  try {
    await User.updateOne(
      { username },
      { $inc: { coins: amount } }
    );
    console.log(`[db] Awarded ${amount} coins to player ${username}`);
  } catch (err) {
    console.error(`[db] Failed to add coins to user ${username}:`, err);
  }
}

export async function savePlayerStats(
  username: string,
  stats: {
    kills: number;
    deaths: number;
    wins: number;
    losses: number;
    shotsFired: number;
    shotsHit: number;
    headshots: number;
    coins: number;
  }
): Promise<void> {
  try {
    await User.updateOne(
      { username },
      {
        $inc: {
          'stats.kills': stats.kills,
          'stats.deaths': stats.deaths,
          'stats.wins': stats.wins,
          'stats.losses': stats.losses,
          'stats.shotsFired': stats.shotsFired,
          'stats.shotsHit': stats.shotsHit,
          'stats.headshots': stats.headshots,
          coins: stats.coins,
        },
      }
    );
    console.log(`[db] Saved stats for player ${username}: +${stats.kills} kills, +${stats.deaths} deaths, +${stats.wins} wins, +${stats.losses} losses, +${stats.coins} coins`);
  } catch (err) {
    console.error(`[db] Failed to save stats for user ${username}:`, err);
  }
}
