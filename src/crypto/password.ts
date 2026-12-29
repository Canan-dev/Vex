export interface PasswordStrength {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Too short' | 'Weak' | 'Fair' | 'Strong' | 'Very strong';
  entropyBits: number;
  feedback: string;
}

const WORD_LIST = [
  'amber', 'anchor', 'atlas', 'autumn', 'badge', 'beacon', 'birch', 'breeze',
  'canyon', 'cedar', 'cipher', 'clover', 'cobalt', 'comet', 'coral', 'crest',
  'dawn', 'delta', 'drift', 'dune', 'echo', 'ember', 'fable', 'falcon',
  'fern', 'fjord', 'flint', 'flora', 'forge', 'frost', 'glade', 'grove',
  'harbor', 'haven', 'hazel', 'horizon', 'ivory', 'jade', 'jasper', 'juniper',
  'kestrel', 'lantern', 'larch', 'ledge', 'linden', 'lotus', 'lunar', 'maple',
  'meadow', 'mesa', 'mist', 'monolith', 'moss', 'nebula', 'north', 'nova',
  'oak', 'oasis', 'obsidian', 'ocean', 'onyx', 'orbit', 'osprey', 'pebble',
  'pine', 'prism', 'pulse', 'quartz', 'quill', 'raven', 'reef', 'ridge',
  'river', 'sable', 'saffron', 'sage', 'sierra', 'silver', 'slate', 'solar',
  'spark', 'spruce', 'star', 'stone', 'storm', 'summit', 'terra', 'thistle',
  'timber', 'topaz', 'trail', 'tulip', 'umber', 'vale', 'vault', 'velvet',
  'verdant', 'vertex', 'vista', 'walnut', 'willow', 'winter', 'wren', 'zenith',
];

function randomInt(maxExclusive: number): number {
  const limit = Math.floor(0x1_0000_0000 / maxExclusive) * maxExclusive;
  const arr = new Uint32Array(1);
  let value: number;
  do {
    globalThis.crypto.getRandomValues(arr);
    value = arr[0];
  } while (value >= limit);
  return value % maxExclusive;
}

export function generatePassphrase(words = 5): string {
  const picked: string[] = [];
  for (let i = 0; i < words; i++) {
    picked.push(WORD_LIST[randomInt(WORD_LIST.length)]);
  }
  const suffix = randomInt(90) + 10;
  return `${picked.join('-')}-${suffix}`;
}

export function evaluatePassword(password: string): PasswordStrength {
  if (!password) {
    return {
      score: 0,
      label: 'Too short',
      entropyBits: 0,
      feedback: 'Use a strong passphrase or at least 12 characters.',
    };
  }

  let pool = 0;
  if (/[a-z]/.test(password)) pool += 26;
  if (/[A-Z]/.test(password)) pool += 26;
  if (/\d/.test(password)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(password)) pool += 32;

  const rawEntropy = password.length * Math.log2(Math.max(pool, 1));

  // Penalize repeated characters or tiny length
  const uniqueChars = new Set(password).size;
  const varietyFactor = Math.min(1, uniqueChars / Math.max(1, Math.min(password.length, 10)));
  const entropyBits = Math.round(rawEntropy * (0.55 + 0.45 * varietyFactor));

  if (password.length < 6) {
    return {
      score: 0,
      label: 'Too short',
      entropyBits,
      feedback: 'Add more characters — aim for 12+ or use a passphrase.',
    };
  }
  if (entropyBits < 40) {
    return {
      score: 1,
      label: 'Weak',
      entropyBits,
      feedback: 'Mix words, uppercase, numbers, or symbols.',
    };
  }
  if (entropyBits < 60) {
    return {
      score: 2,
      label: 'Fair',
      entropyBits,
      feedback: 'Good start — adding a couple more words makes it much stronger.',
    };
  }
  if (entropyBits < 85) {
    return {
      score: 3,
      label: 'Strong',
      entropyBits,
      feedback: 'Strong password suitable for sensitive files.',
    };
  }
  return {
    score: 4,
    label: 'Very strong',
    entropyBits,
    feedback: 'Excellent entropy — keep it stored safely.',
  };
}
