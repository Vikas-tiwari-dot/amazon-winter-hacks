// Devanagari -> Roman helpers. Used so Hindi speech-to-text output (often Devanagari)
// can flow through the same number/name logic as Hinglish text.

// Known words (checked after removing nukta and normalizing chandrabindu).
const WORDS = {
  // numbers
  'एक': 'ek', 'दो': 'do', 'तीन': 'teen', 'चार': 'chaar', 'पांच': 'paanch', 'छह': 'chhe', 'छः': 'chhe', 'छे': 'chhe',
  'सात': 'saat', 'आठ': 'aath', 'नौ': 'nau', 'दस': 'das', 'ग्यारह': 'gyarah', 'बारह': 'barah', 'तेरह': 'terah',
  'चौदह': 'chaudah', 'पंद्रह': 'pandrah', 'सोलह': 'solah', 'सत्रह': 'satrah', 'अठारह': 'atharah', 'उन्नीस': 'unnis',
  'बीस': 'bees', 'पच्चीस': 'pachis', 'तीस': 'tees', 'चालीस': 'chalis', 'पचास': 'pachas', 'साठ': 'saath',
  'सत्तर': 'sattar', 'अस्सी': 'assi', 'नब्बे': 'nabbe', 'सौ': 'sau', 'हजार': 'hazaar', 'लाख': 'lakh',
  'डेढ': 'dedh', 'ढाई': 'dhai', 'सवा': 'sava', 'साढे': 'saadhe', 'पौने': 'paune',
  // money
  'रुपये': 'rs', 'रुपए': 'rs', 'रूपये': 'rs', 'रुपया': 'rs', 'रुपयों': 'rs', 'रूपए': 'rs', 'रू': 'rs',
  // common command words
  'आज': 'aaj', 'कल': 'kal', 'परसों': 'parso', 'हाँ': 'haan', 'हां': 'haan', 'जी': 'ji', 'ठीक': 'theek', 'है': 'hai',
  'हैं': 'hain', 'कर': 'kar', 'करो': 'karo', 'दिया': 'diya', 'दिये': 'diye', 'दिए': 'diye', 'नहीं': 'nahi',
  'मत': 'mat', 'रुको': 'ruko', 'गलत': 'galat', 'सही': 'sahi', 'कैंसिल': 'cancel', 'रद्द': 'cancel',
  'उधार': 'udhaar', 'उधारी': 'udhaar', 'खर्चा': 'kharcha', 'खर्च': 'kharcha', 'बिल': 'bill', 'सेल': 'sale',
  'बिक्री': 'sale', 'बेची': 'bechi', 'बेचा': 'becha', 'बिक': 'bik', 'गए': 'gaye', 'गये': 'gaye', 'हुई': 'hui',
  'हुआ': 'hua', 'वापस': 'wapas', 'किए': 'kiye', 'किये': 'kiye', 'को': 'ko', 'ने': 'ne', 'का': 'ka', 'की': 'ki',
  'के': 'ke', 'पैसे': 'paise', 'सामान': 'samaan', 'बताओ': 'batao', 'बताइए': 'batao', 'बता': 'bata', 'कितना': 'kitna',
  'कितनी': 'kitni', 'कितने': 'kitne', 'बचा': 'bacha', 'बची': 'bachi', 'स्टॉक': 'stock', 'कम': 'kam', 'आए': 'aaye',
  'आये': 'aaye', 'आया': 'aaya', 'हिसाब': 'hisaab', 'सुनाओ': 'sunao', 'मदद': 'madad', 'दोबारा': 'dobara',
  'बोलो': 'bolo', 'पिछला': 'pichla', 'पिछले': 'pichle', 'हटाओ': 'hatao', 'वाला': 'wala', 'सबसे': 'sabse',
  'ज्यादा': 'zyada', 'अधिक': 'zyada', 'इस': 'is', 'हफ्ते': 'hafte', 'महीने': 'mahine', 'महीना': 'mahine',
  'मुनाफा': 'profit', 'किलो': 'kg', 'ग्राम': 'gram', 'लीटर': 'litre', 'पैकेट': 'packet', 'दर्जन': 'dozen',
  'बोरी': 'bori', 'पेटी': 'peti', 'चीनी': 'cheeni', 'आटा': 'atta', 'चावल': 'chawal', 'तेल': 'tel', 'दाल': 'dal',
  'दूध': 'doodh', 'नमक': 'namak', 'साबुन': 'sabun', 'हल्दी': 'haldi', 'बिजली': 'bijli', 'किराया': 'kiraya',
  'भाव': 'bhaav', 'कितनी': 'kitni', 'रिमाइंडर': 'reminder', 'ग्राहक': 'customer', 'कस्टमर': 'customer',
  'और': 'aur', 'वही': 'wahi', 'अमाउंट': 'amount', 'किसका': 'kiska', 'किस': 'kis', 'में': 'mein', 'से': 'se',
};

const CONS = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh',
  'ष': 'sh', 'स': 's', 'ह': 'h', 'ळ': 'l',
};
const IVOW = {
  'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo', 'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au',
};
const MATRA = {
  'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ृ': 'ri',
};
const VIRAMA = '्';
const NASAL = new Set(['ं', 'ँ']);

export function devDigitsToAscii(s) {
  return s.replace(/[०-९]/g, (c) => String('०१२३४५६७८९'.indexOf(c)));
}

function canon(token) {
  return token.replace(/\u093C/g, '').replace(/ँ/g, 'ं').replace(/पाँच/g, 'पांच');
}

// Generic transliteration for names (approximate but consistent).
export function devToRoman(token) {
  const chars = [...canon(token)];
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    if (CONS[c]) {
      out += CONS[c];
      const next = chars[i + 1];
      if (next && (MATRA[next] || next === VIRAMA)) continue; // matra/virama decides the vowel
      if (i === chars.length - 1) continue; // schwa deletion at word end
      out += 'a';
    } else if (MATRA[c]) out += MATRA[c];
    else if (IVOW[c]) out += IVOW[c];
    else if (c === VIRAMA) continue;
    else if (NASAL.has(c)) out += 'n';
    else if (c === 'ः') out += 'h';
    else out += c;
  }
  return out;
}

// Replace every Devanagari run in text with Roman (dictionary first, else transliteration).
export function romanizeDevanagari(text) {
  return text.replace(/[\u0900-\u097F]+/g, (run) => {
    const key = canon(run);
    return ` ${WORDS[key] ?? WORDS[run] ?? devToRoman(run)} `;
  });
}

export const hasDevanagari = (s) => /[\u0900-\u097F]/.test(s);
