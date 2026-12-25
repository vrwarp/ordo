/** Characters and emoji to insert, each with the words it is found by. */
export const CHARACTERS: readonly { name: string; items: readonly (readonly [string, string])[] }[] = [
  {
    name: 'Smileys and people',
    items: read(
      `😀 grin smile happy|😃 smile happy|😄 laugh smile happy|😁 beam grin|😆 laugh|😂 tears joy laugh|🙂 smile|😉 wink|😊 blush smile|😇 angel halo|🥰 love hearts|😍 love eyes|🤗 hug|🤔 think question|😮 wow surprised|😢 cry sad|😭 sob cry sad|😅 sweat relief|😴 sleep tired|😎 cool sunglasses|🥳 party celebrate|🙌 raise hands praise worship|👏 clap applause|🙏 pray thanks please|🤝 handshake agree welcome|👍 thumbs up yes|👎 thumbs down no|👋 wave hello welcome|✋ hand stop raise|✊ fist|💪 strong strength|👉 point right|👈 point left|👆 point up|👇 point down|👀 eyes look|👶 baby child|🧒 child kid|👨‍👩‍👧‍👦 family parents|👥 people group|🗣️ speak talk|🚶 walk|🏃 run`,
    ),
  },
  {
    name: 'Church and faith',
    items: read(
      `✝ cross|✞ cross|☧ chi rho christ|✟ cross|🕊️ dove peace spirit|⛪ church building|📖 bible book read|📜 scroll scripture|🕯️ candle light advent|🔥 fire spirit|👑 crown king|🍞 bread communion|🍷 wine cup communion|🍇 grapes vine fruit|🌾 wheat harvest|🐟 fish|🐑 sheep lamb|🦁 lion|🌿 branch olive palm|💧 water drop baptism|🌊 wave water sea|⛰️ mountain|🌅 sunrise morning easter|⭐ star|🌟 star shine|✨ sparkle|🌈 rainbow promise|⚓ anchor hope|🗝️ key|🚪 door|🛐 worship pray|🎄 christmas tree|🎁 gift christmas|🔔 bell|👼 angel|🎶 music notes song|🎵 music note song|🎤 microphone sing|🎸 guitar|🎹 piano keys|🥁 drum|🎻 violin`,
    ),
  },
  {
    name: 'Things and events',
    items: read(
      `❤️ heart love red|🧡 heart orange|💛 heart yellow|💚 heart green|💙 heart blue|💜 heart purple|🤍 heart white|💔 broken heart|💡 idea light bulb|📌 pin|📍 place location|📅 calendar date|⏰ alarm clock time|🕙 clock ten time|⏳ hourglass time|📣 announce megaphone|📢 announce loudspeaker|✉️ mail letter|📧 email mail|📞 phone call|📱 phone mobile|💻 computer laptop|🌐 web website internet|📷 camera photo|🎥 film video|📝 note write|✏️ pencil write|📚 books study|🎓 graduate school|☕ coffee|🍕 pizza food|🥪 sandwich lunch|🍽️ meal dinner food|🍰 cake|🎂 birthday cake|🎉 party celebrate|🎈 balloon|🏆 trophy win|⚽ football soccer|🏀 basketball|🏕️ camp camping|🚌 bus|🚗 car drive|✈️ plane mission trip|🏠 house home|🏥 hospital|🌍 world earth africa europe|🌎 world earth americas|🌏 world earth asia|🌱 seedling grow|🌳 tree|🌸 flower blossom|🌻 sunflower|☀️ sun|🌙 moon night|❄️ snow winter|☔ rain umbrella|💰 money giving|💳 card payment|🛒 shopping cart|🧹 clean broom|🔨 hammer work|⚠️ warning|❗ exclamation important|❓ question|✅ check done yes|❌ cross no wrong`,
    ),
  },
  {
    name: 'Arrows and marks',
    items: read(
      `→ arrow right|← arrow left|↑ arrow up|↓ arrow down|↔ arrow both|⇒ arrow double right|⇐ arrow double left|↻ again repeat|➜ arrow right|✓ check|✔ check heavy|✗ cross wrong|✘ cross heavy|★ star black|☆ star white|● dot circle|○ circle|■ square|□ square white|▲ triangle up|▶ triangle play|◆ diamond|♥ heart|♪ note music|♫ notes music|♯ sharp music|♭ flat music|• bullet dot|· middle dot|… ellipsis dots|† dagger|‡ double dagger|§ section|¶ paragraph|※ note reference`,
    ),
  },
  {
    name: 'Punctuation and signs',
    items: read(
      `— dash em|– dash en|“ quote open double|” quote close double|‘ quote open single|’ apostrophe quote close|« quote guillemet|» quote guillemet|¿ question spanish|¡ exclamation spanish|© copyright|® registered|™ trademark|° degree|№ number|½ half|⅓ third|¼ quarter|¾ three quarters|× times multiply|÷ divide|± plus minus|≈ about almost|≠ not equal|≤ less|≥ more greater|∞ infinity|√ root|π pi|€ euro|£ pound|¥ yen|₩ won|₹ rupee|¢ cent|¹ one superscript|² two superscript|³ three superscript`,
    ),
  },
  {
    name: 'Letters',
    items: read(
      `á a accent|à a grave|â a circumflex|ä a umlaut|ã a tilde|å a ring|æ ae|ç c cedilla|é e accent|è e grave|ê e circumflex|ë e umlaut|í i accent|ï i umlaut|ñ n tilde|ó o accent|ô o circumflex|ö o umlaut|õ o tilde|ø o slash|œ oe|ß ss german|ú u accent|ü u umlaut|Á A accent|É E accent|Í I accent|Ñ N tilde|Ó O accent|Ö O umlaut|Ú U accent|Ü U umlaut|α alpha greek|β beta greek|γ gamma greek|δ delta greek|θ theta greek|λ lambda greek|μ mu greek|σ sigma greek|φ phi greek|χ chi greek|ψ psi greek|ω omega greek|Α Alpha greek|Ω Omega greek|א alef hebrew|ב bet hebrew|ה he hebrew|ו vav hebrew|י yod hebrew|ל lamed hebrew|ם mem hebrew|ש shin hebrew|ת tav hebrew`,
    ),
  },
];

function read(s: string): (readonly [string, string])[] {
  return s.split('|').map((x) => {
    const at = x.indexOf(' ');
    return [x.slice(0, at), x.slice(at + 1)];
  });
}

/** What a search finds: every typed word starts one of the character's. */
export function findCharacters(q: string): (readonly [string, string])[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return CHARACTERS.flatMap((g) =>
    g.items.filter(
      ([c, names]) =>
        c === q.trim() ||
        words.every((w) =>
          names
            .toLowerCase()
            .split(' ')
            .some((n) => n.startsWith(w)),
        ),
    ),
  );
}
