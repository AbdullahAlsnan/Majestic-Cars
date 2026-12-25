/* =====================================================================
   Ask Majestic — assistant bundle, LAZY-LOADED since revision 23.
   In revision 22 this code shipped inline in index.html and added ~41 KB
   to the initial shell. It now lives here and is fetched by majChatOpen()
   in index.html only when a visitor first taps the chat button; from that
   moment behaviour is exactly revision 22: same panel, same CSS, same
   majBrain rules engine, same /api/question logging of unanswered
   questions, same majAskLLM() upgrade seam. Panel CSS + DOM are injected
   below; the brain + glue follow verbatim.
   ===================================================================== */
(function(){
  var st=document.createElement('style');st.id='majChatCss';
  st.textContent=`#majChatPanel{position:fixed;bottom:calc(86px + env(safe-area-inset-bottom));inset-inline-start:12px;z-index:71;width:min(384px,calc(100vw - 24px));height:min(600px,calc(100dvh - 130px));background:#fff;border-radius:16px;box-shadow:0 24px 60px rgba(20,4,8,.35);display:none;flex-direction:column;overflow:hidden;border:1px solid #e5d9c8}
#majChatPanel.open{display:flex}
.majHead{background:linear-gradient(120deg,#6d1420,#4a0d16);color:#fff;padding:13px 16px;display:flex;align-items:center;gap:10px}
.majHead .t{font-weight:800;font-size:16px;color:#f3d27a}
.majHead .s{font-size:12px;opacity:.85}
.majHead button{margin-inline-start:auto;background:rgba(255,255,255,.14);border:0;color:#fff;width:30px;height:30px;border-radius:8px;cursor:pointer;font-size:15px}
.majMsgs{flex:1;overflow-y:auto;padding:12px;background:#faf7f2;display:flex;flex-direction:column;gap:8px}
.majMsg{max-width:86%;padding:9px 12px;border-radius:13px;font-size:14px;line-height:1.55;white-space:pre-line;word-break:break-word}
.majMsg.bot{background:#fff;border:1px solid #eadfce;border-start-start-radius:4px;align-self:flex-start;color:#221a12}
.majMsg.me{background:#6d1420;color:#fff;border-start-end-radius:4px;align-self:flex-end}
.majCars{display:flex;flex-direction:column;gap:6px;align-self:flex-start;max-width:92%}
.majCar{display:block;background:#fff;border:1px solid #e7c65a;border-radius:11px;padding:8px 11px;text-decoration:none;color:#4a0d16;font-weight:700;font-size:13.5px}
.majCar span{display:block;font-weight:400;color:#7a6a55;font-size:12px}
.majBtns{display:flex;gap:8px;align-self:flex-start;flex-wrap:wrap}
.majBtns a{text-decoration:none;font-weight:700;font-size:13px;padding:8px 13px;border-radius:999px}
.majBtns .call{background:#4a0d16;color:#f3d27a}
.majBtns .wa{background:#1faa55;color:#fff}
.majChips{display:flex;gap:6px;flex-wrap:wrap;padding:8px 10px 2px;background:#faf7f2}
.majChips button{border:1px solid #c9a227;background:#fff;color:#6d1420;border-radius:999px;padding:5px 11px;font-size:12.5px;font-weight:700;cursor:pointer}
.majInput{display:flex;gap:8px;padding:10px;border-top:1px solid #eee;background:#fff}
.majInput input{flex:1;border:1px solid #ddd;border-radius:10px;padding:10px 12px;font-size:14px;min-width:0}
.majInput button{background:#6d1420;color:#f3d27a;border:0;border-radius:10px;padding:0 16px;font-weight:800;cursor:pointer;font-size:14px}
@media(max-width:640px){#majChatPanel{bottom:calc(132px + env(safe-area-inset-bottom));height:min(560px,calc(100dvh - 190px))}}
html[data-theme="dark"] #majChatPanel{background:#17181d;border-color:#3a3222}
html[data-theme="dark"] .majMsgs{background:#101114}
html[data-theme="dark"] .majMsg.bot{background:#1d1f26;border-color:#33302a;color:#e8edf3}
html[data-theme="dark"] .majCar{background:#1d1f26;color:#f3d27a}
html[data-theme="dark"] .majCar span{color:#a79e8d}
html[data-theme="dark"] .majChips{background:#101114}
html[data-theme="dark"] .majChips button{background:#1d1f26;color:#f3d27a}
html[data-theme="dark"] .majInput{background:#17181d;border-top-color:#2b2f37}
html[data-theme="dark"] .majInput input{background:#101114;border-color:#2b2f37;color:#e8edf3}`;
  document.head.appendChild(st);
  var host=document.createElement('div');
  host.innerHTML=`<div id="majChatPanel" role="dialog" aria-label="Ask Majestic">
  <div class="majHead">
    <div><div class="t" id="majTitle">Ask Majestic</div><div class="s" id="majSub">Majestic Cars · Arad</div></div>
    <button onclick="majChatToggle()" aria-label="Close">✕</button>
  </div>
  <div class="majMsgs" id="majMsgs"></div>
  <div class="majChips" id="majChips"></div>
  <div class="majInput">
    <input id="majText" type="text" autocomplete="off" onkeydown="if(event.key==='Enter')majChatSend()">
    <button id="majSend" onclick="majChatSend()">Send</button>
  </div>
</div>`;
  document.body.appendChild(host.firstElementChild);
})();

/*MAJ_BRAIN_START*/
/* Ask Majestic brain — pure rules engine over the live catalogue + a curated
   knowledge base. No prices are ever quoted (the catalogue holds none), no
   financing approval is ever promised, and anything it cannot ground in the
   catalogue/KB falls back to a WhatsApp handoff. */
function majBrain(rawQ, lang, catalog, now){
  const ar = lang === 'ar';
  const q = ' ' + String(rawQ || '').toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').trim() + ' ';
  const has = (...ws) => ws.some(w => q.includes(w));
  const WA_NEW = '66991113', WA_USED = '66995777', SHOWROOM = '17466663';
  const T = (en, arc) => (ar ? arc : en);
  const R = (kind, text, extra) => Object.assign({ kind, text, cars: [], wa: WA_NEW }, extra || {});

  /* opening hours, computed on Bahrain time (same hours as the site badge) */
  const openNow = () => { try {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Bahrain', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(now || new Date());
    const wd = p.find(x => x.type === 'weekday').value;
    const t = (+p.find(x => x.type === 'hour').value % 24) * 60 + (+p.find(x => x.type === 'minute').value);
    return wd === 'Fri' ? (t >= 990 && t < 1200) : (t >= 510 && t < 1230);
  } catch (e) { return null; } };

  /* ---- catalogue matching ---- */
  const BRANDS = [['toyota','تويوتا','Toyota'],['nissan','نيسان','Nissan'],['hyundai','هيونداي','Hyundai'],['kia','كيا','Kia'],['lexus','لكزس','Lexus'],['mercedes','مرسيدس','Mercedes-Benz'],['bmw','بي ام','BMW'],['ford','فورد','Ford'],['chevrolet','شيفروليه','Chevrolet'],['mg','ام جي','MG'],['haval','هافال','Haval'],['jetour','جيتور','Jetour'],['changan','شانجان','Changan'],['geely','جيلي','Geely'],['mazda','مازدا','Mazda'],['honda','هوندا','Honda'],['mitsubishi','ميتسوبيشي','Mitsubishi'],['suzuki','سوزوكي','Suzuki'],['land rover','رينج روفر','Land Rover'],['لاند روفر','Land Rover','Land Rover'],['jeep','جيب','Jeep'],['audi','اودي','Audi'],['أودي','اودي','Audi'],['porsche','بورش','Porsche'],['volkswagen','فولكس','Volkswagen'],['genesis','جينيسيس','Genesis'],['infiniti','انفينيتي','Infiniti'],['gmc','جي ام سي','GMC'],['cadillac','كاديلاك','Cadillac'],['chery','شيري','Chery'],['baic','بايك','BAIC'],['tank','تانك','Tank'],['omoda','اومودا','Omoda'],['jaecoo','جايكو','Jaecoo'],['bestune','بيستيون','Bestune'],['soueast','ساوايست','Soueast'],['exeed','اكسيد','Exeed'],['hongqi','هونشي','Hongqi'],['jac','جاك','JAC'],['maxus','ماكسوس','Maxus'],['isuzu','ايسوزو','Isuzu'],['subaru','سوبارو','Subaru'],['peugeot','بيجو','Peugeot'],['renault','رينو','Renault'],['volvo','فولفو','Volvo'],['mini','ميني','Mini'],['jaguar','جاكوار','Jaguar'],['maserati','مازيراتي','Maserati'],['bentley','بنتلي','Bentley'],['ferrari','فيراري','Ferrari'],['lamborghini','لامبورغيني','Lamborghini'],['rolls','رولز','Rolls-Royce'],['aston','استون','Aston Martin'],['mclaren','مكلارين','McLaren'],['lotus','لوتس','Lotus'],['alfa','الفا','Alfa Romeo'],['dodge','دودج','Dodge'],['ram','رام','Ram'],['lincoln','لينكولن','Lincoln'],['gac','جي ايه سي','GAC']];
  const BODIES = [['suv','دفع رباعي','SUV'],['عائلية','عائلي','SUV'],['family','سبع','SUV'],['sedan','سيدان','Sedan'],['pickup','بيكب','Pickup'],['بكب','بيكب','Pickup'],['truck','بيكب','Pickup'],['coupe','كوبيه','Coupe'],['hatchback','هاتشباك','Hatchback'],['mpv','فان','MPV'],['van','فان','MPV']];
  function matchCars(){
    let brand = null;
    for (const [a1, a2, name] of BRANDS) { if (q.includes(' ' + a1) || q.includes(a2)) { brand = name; break; } }
    let body = null;
    for (const [a1, a2, name] of BODIES) { if (q.includes(a1) || q.includes(a2)) { body = name; break; } }
    let seats = 0;
    const sm = q.match(/([5-9])\s*(seat|seater|مقاعد|ركاب|passenger)/) || (has('7 seater','seven seat','سبع مقاعد','٧ مقاعد','سبعة مقاعد') ? [0, '7'] : null) || (has('8 seater','ثمان مقاعد','٨ مقاعد') ? [0, '8'] : null);
    if (sm) seats = +sm[1];
    let fuel = null;
    if (has('hybrid','هايبرد','هجين')) fuel = 'Hybrid';
    else if (has('electric','كهربا')) fuel = 'Electric';
    else if (has('diesel','ديزل')) fuel = 'Diesel';
    const MODEL_ALIASES = [['كورولا','corolla'],['كامري','camry'],['راف فور','rav4'],['لاندكروزر','land cruiser'],['لاند كروزر','land cruiser'],['باترول','patrol'],['التيما','altima'],['صني','sunny'],['اكس تريل','x-trail'],['توسان','tucson'],['النترا','elantra'],['سوناتا','sonata'],['كريتا','creta'],['سانتافي','santa fe'],['كونا','kona'],['سبورتاج','sportage'],['سيلتوس','seltos'],['سونيت','sonet'],['بيجاس','pegas'],['هايلوكس','hilux'],['برادو','prado'],['فورتشنر','fortuner'],['يارس','yaris'],['افالون','avalon']];
    let modelPhrase = null;
    for (const [alias, phrase] of MODEL_ALIASES) { if (q.includes(alias)) { modelPhrase = phrase; break; } }
    if (!modelPhrase) { let best = 0; for (const c of catalog) { const ml = String(c.model).toLowerCase(); if (ml.length >= 3 && ml.length > best && q.includes(ml)) { modelPhrase = ml; best = ml.length; } } }
    let modelHit = false;
    const scored = [];
    for (const c of catalog) {
      if (brand && c.brand !== brand) continue;
      if (body && c.body !== body) continue;
      if (seats && !(parseInt((c.specs || {}).Seats) >= seats)) continue;
      if (fuel && !String((c.specs || {}).Fuel || '').toLowerCase().includes(fuel.toLowerCase())) continue;
      let s = 1;
      if (brand) s += 5;
      if (body) s += 3;
      const modelLc = String(c.model).toLowerCase();
      if (modelPhrase && modelLc === modelPhrase) { s += 12; modelHit = true; }
      else if (modelPhrase && modelLc.includes(modelPhrase)) { s += 6; modelHit = true; }
      else { const modelTokens = modelLc.split(/[^a-z0-9]+/).filter(x => x.length >= 3); if (modelTokens.some(t => q.includes(t))) { s += 6; modelHit = true; } }
      if (c.stock === 'stock' || c.stock === 'Available') s += 2;
      scored.push({ c, s });
    }
    scored.sort((a, b) => b.s - a.s);
    const strong = brand || body || seats || fuel || modelHit;
    return { list: scored.slice(0, 3).map(x => x.c), strong, brand, modelHit };
  }

  /* ---- intents (price first: it always wins) ---- */
  if (has('price','cost','how much','how much is','how much does','سعر','بكم','كم سعر','الثمن','اسعار','أسعار'))
    { const m = matchCars(); return R('price', T(
      'Every car at Majestic Cars is Call for Price, so I can\'t quote a price here. Call the showroom on ' + SHOWROOM + ' or message us on WhatsApp and the team will give you the exact price straight away.',
      'كل سيارات الفخامة للسيارات أسعارها عند الاتصال، فما أقدر أعطيك سعر هنا. اتصل بالمعرض على ' + SHOWROOM + ' أو راسلنا واتساب والفريق يعطيك السعر الدقيق فوراً.'),
      { cars: (m.strong ? m.list : []), wa: (has(' used ','مستعمل','مستعملة','second hand','pre-owned') ? WA_USED : WA_NEW) }); }

  if (has('rent to own','rent-to-own','إيجار للتملك','ايجار للتملك','تملك'))
    return R('handoff', T(
      'Rent-to-own is available through Al Tamweel Al Watani (National Finance), not directly from the showroom. Message us on WhatsApp ' + WA_NEW + ' and we will connect you and check the best option for you.',
      'الإيجار للتملك متوفر عن طريق التمويل الوطني، وليس من المعرض مباشرة. راسلنا واتساب ' + WA_NEW + ' ونوصلك فيهم ونشوف لك أفضل خيار.'));

  if (has('financ','installment','instalment','loan','down payment','monthly','bank approv','تمويل','اقساط','أقساط','قسط','مقدم','بنك','شهري','راتب'))
    return R('handoff', T(
      'We arrange financing on new cars: zero down payment on selected cars and installments up to 7 years, always subject to bank approval. Used cars are cash. Send your details on WhatsApp ' + WA_NEW + ' and we will check your eligibility and arrange the best available option for you.',
      'نرتب التمويل على السيارات الجديدة: بدون دفعة أولى على سيارات مختارة وأقساط لين 7 سنوات، وكلها حسب موافقة البنك. السيارات المستعملة كاش. أرسل بياناتك واتساب ' + WA_NEW + ' ونشيك لك الأهلية ونرتب لك أفضل خيار متاح.'));

  /* Used cars — revision 32: the Used Cars section (Showroom > Used
     Cars, /used/) holds inspected used cars, cash only, any year.
     Enquiries route to the used-cars WhatsApp 66995777. */
  if (has(' used ','مستعمل','مستعملة','second hand','pre-owned')) {
    const usedList = (catalog || []).filter(c => c.cond === 'Used' || c.used);
    const m = matchCars();
    const matched = m.strong ? m.list.filter(c => c.cond === 'Used' || c.used) : [];
    if (matched.length) return R('cars', T(
      'Yes — we have a dedicated Used Cars section; every used car is inspected and sold for cash. Here is a match from our used stock — tap it to open its page, or message the used-cars team on WhatsApp ' + WA_USED + '.',
      'نعم — عندنا قسم خاص للسيارات المستعملة، وكلها مفحوصة والبيع كاش. هذه سيارة مطابقة من مخزون المستعمل — اضغط عليها لعرض صفحتها، أو راسل فريق المستعمل واتساب ' + WA_USED + '.'),
      { wa: WA_USED, cars: matched });
    return R('handoff', T(
      'We have a dedicated Used Cars section (Showroom > Used Cars): inspected used cars, cash only, any year. Stock changes fast — WhatsApp the used-cars team on ' + WA_USED + ' or call the showroom on ' + SHOWROOM + ' for today\'s availability.',
      'عندنا قسم خاص للسيارات المستعملة (المعرض > سيارات مستعملة): سيارات مفحوصة والبيع كاش، بأي سنة. المخزون يتغير بسرعة — راسل فريق المستعمل واتساب ' + WA_USED + ' أو اتصل بالمعرض ' + SHOWROOM + ' لتوفر اليوم.'),
      { wa: WA_USED, cars: usedList.slice(0, 3) });
  }

  if (has('package','included','warranty','insurance','nano','ceramic','tint','under seal','underseal','شامل','الباقة','باقة','ضمان','تأمين','تامين','نانو','سيراميك','تظليل','اندر سيل','هدية'))
    return R('text', T(
      'Every car comes with the Majestic standard package included: registration, Gold Insurance, window tinting with a 10-year warranty, Nano Ceramic (its warranty stays valid while it is serviced at the showroom every 6 months), underseal with a 25-year warranty, and a special gift from the showroom.',
      'كل سيارة عندنا تجي مع باقة الفخامة القياسية شاملة: التسجيل، تأمين ذهبي، تظليل بضمان 10 سنوات، نانو سيراميك (ضمانه يستمر ما دامت صيانته عندنا في المعرض كل 6 أشهر)، أندر سيل بضمان 25 سنة، وهدية خاصة من المعرض.'));

  if (has('hour','open','close','when do you','timing','دوام','مفتوح','تفتحون','اوقات','أوقات','ساعات','متى'))
    { const o = openNow(); const nowTxt = o === null ? '' : (o ? T(' We are open now.', ' وحالياً المعرض مفتوح.') : T(' We are closed right now.', ' وحالياً المعرض مغلق.'));
      return R('text', T(
        'Our hours: Saturday to Thursday 8:30 AM – 8:30 PM, and Friday 4:30 PM – 8:00 PM.' + nowTxt,
        'أوقات دوامنا: من السبت إلى الخميس ٨:٣٠ صباحاً – ٨:٣٠ مساءً، والجمعة ٤:٣٠ – ٨:٠٠ مساءً.' + nowTxt)); }

  if (has('where','location','address','direction','map','وين','العنوان','الموقع','لوكيشن','طريق'))
    return R('text', T(
      'You will find us at Majestic Car Centre, Building 1518, Road 4338, Arad, Bahrain. Call ' + SHOWROOM + ' if you need help finding us.',
      'تلقانا في مركز الفخامة للسيارات، مبنى 1518، طريق 4338، عراد، البحرين. اتصل على ' + SHOWROOM + ' إذا تحتاج مساعدة في الوصول.'));

  if (has('sell my','sell your','trade in','trade-in','exchange my','part exchange','ابيع','أبيع','بيع سيارتي','بدل','استبدال','تثمين','ثمن سيارتي'))
    return R('handoff', T(
      'We buy cars too. Send your car\'s details and photos on WhatsApp ' + WA_USED + ' (used cars) and the team will arrange a valuation — or use the Sell Your Car form on this site.',
      'نشتري السيارات بعد. أرسل بيانات سيارتك وصورها واتساب ' + WA_USED + ' (للمستعمل) والفريق يرتب لك التثمين — أو استخدم نموذج «بيع سيارتك» في الموقع.'),
      { wa: WA_USED });

  if (has('compare','مقارنة','قارن'))
    return R('text', T(
      'To compare cars: open the Cars section, tap Compare on any car card to add it, and the compare bar at the bottom will open your side-by-side comparison (up to 3 cars).',
      'للمقارنة: افتح قسم السيارات، اضغط «مقارنة» على أي بطاقة سيارة لإضافتها، وشريط المقارنة تحت بيفتح لك مقارنة جنب بعض (لين 3 سيارات).'));

  if (has('favourite','favorite','saved car','المفضلة','مفضلة','حفظت'))
    return R('text', T(
      'Tap the heart on any car card to save it, then open Favourites from the menu to see all your saved cars in one place.',
      'اضغط القلب على أي بطاقة سيارة لحفظها، وبعدين افتح «المفضلة» من القائمة وتشوف كل سياراتك المحفوظة في مكان واحد.'));

  if (has('brochure','catalogue','catalog pdf','كتالوج','بروشور'))
    return R('text', T(
      'Brochures live on each car\'s page — open the car you want and tap View Brochure to download its official catalogue.',
      'البروشورات موجودة في صفحة كل سيارة — افتح السيارة اللي تبيها واضغط «عرض البروشور» لتنزيل كتالوجها الرسمي.'));

  if (has('phone','number','contact','whatsapp','call you','رقم','تلفون','تواصل','واتساب','اتصل'))
    return R('text', T(
      'Showroom: ' + SHOWROOM + ' · New cars & financing WhatsApp: ' + WA_NEW + ' · Used cars WhatsApp: ' + WA_USED + '. Message us any time and the team will reply during opening hours.',
      'المعرض: ' + SHOWROOM + ' · واتساب السيارات الجديدة والتمويل: ' + WA_NEW + ' · واتساب المستعمل: ' + WA_USED + '. راسلنا أي وقت والفريق يرد عليك خلال أوقات الدوام.'));

  if (has('source','order for me','bring me','looking for','find me','ابحث','أبحث','تدور','توفرون','تجيبون','طلب خاص'))
    return R('handoff', T(
      'Many of our cars are listed On Request — we source them for you. Tell us the model on WhatsApp ' + WA_NEW + ' and we will check availability and arrange it.',
      'كثير من سياراتنا «عند الطلب» — نوفرها لك. قل لنا الموديل واتساب ' + WA_NEW + ' ونشيك لك التوفر ونرتبها لك.'));

  if (q.trim().length <= 22 && has('hello','hi','hey','salam','سلام','مرحبا','هلا','صباح','مساء'))
    return R('text', T(
      'Hello, and welcome to Majestic Cars. Ask me about any car, financing, our opening hours, the included package, or how to sell your car.',
      'هلا ومرحباً فيك في الفخامة للسيارات. اسألني عن أي سيارة، التمويل، أوقات الدوام، الباقة المشمولة، أو كيف تبيع سيارتك.'));

  /* ---- catalogue answers ---- */
  const m = matchCars();
  if (m.list.length && m.strong) {
    const wantsSpecs = has('spec','engine','power','hp','seat','fuel','مواصفات','محرك','قوة','مقاعد','وقود','حصان');
    if (wantsSpecs && m.list.length >= 1 && m.modelHit) {
      const c = m.list[0], sp = c.specs || {}, waC = (c.cond === 'Used' || c.used) ? WA_USED : WA_NEW;
      const L = (k, en, arc) => sp[k] ? ('\n' + (ar ? arc : en) + ': ' + sp[k]) : '';
      return R('car', T(
        'Here is the ' + c.brand + ' ' + c.model + ' ' + c.year + ' ' + c.trim + ' from our catalogue:' +
          L('Engine', 'Engine', 'المحرك') + L('Power', 'Power', 'القوة') + L('Transmission', 'Transmission', 'ناقل الحركة') +
          L('Drivetrain', 'Drivetrain', 'الدفع') + L('Fuel', 'Fuel', 'الوقود') + L('Seats', 'Seats', 'المقاعد') +
          '\nPrice: Call for Price — call ' + SHOWROOM + ' or WhatsApp ' + waC + '.',
        'هذه ' + c.brand + ' ' + c.model + ' ' + c.year + ' ' + c.trim + ' من كتالوجنا:' +
          L('Engine', 'Engine', 'المحرك') + L('Power', 'Power', 'القوة') + L('Transmission', 'Transmission', 'ناقل الحركة') +
          L('Drivetrain', 'Drivetrain', 'الدفع') + L('Fuel', 'Fuel', 'الوقود') + L('Seats', 'Seats', 'المقاعد') +
          '\nالسعر عند الاتصال — اتصل ' + SHOWROOM + ' أو واتساب ' + waC + '.'),
        { cars: m.list.slice(0, 1) });
    }
    return R('cars', T(
      'Here are matches from our catalogue (every price is Call for Price — tap a car for details):',
      'هذه سيارات مطابقة من كتالوجنا (كل الأسعار عند الاتصال — اضغط أي سيارة للتفاصيل):'),
      { cars: m.list });
  }
  if (m.brand || has('car','cars','سيارة','سياره','سيارات'))
    return R('fallback', T(
      'I couldn\'t find an exact match for that in the catalogue. Tell me a brand, a type (SUV, sedan, pickup) or how many seats you need — or message us on WhatsApp ' + WA_NEW + ' and we will find it for you.',
      'ما لقيت تطابق دقيق في الكتالوج. قل لي الماركة، أو النوع (دفع رباعي، سيدان، بيكب) أو كم مقعد تحتاج — أو راسلنا واتساب ' + WA_NEW + ' وندورها لك.'));

  return R('fallback', T(
    'I don\'t have an answer for that one yet. Message the team on WhatsApp and they will help you right away.',
    'ما عندي إجابة لهذا السؤال بعد. راسل الفريق على واتساب وبيساعدونك فوراً.'));
}
/*MAJ_BRAIN_END*/

/* LLM upgrade seam: Phase 3 ships rules-only (no API key exists yet). To
   upgrade, point this function at a chat endpoint and return {text}; the
   rules brain stays as the grounded fallback. */
function majAskLLM(q) { return Promise.resolve(null); }

const majEl = id => document.getElementById(id);
const majLang = () => (typeof srLang !== 'undefined' ? srLang : (document.body.classList.contains('ar') ? 'ar' : 'en'));
let majGreeted = false;
function majLocalize() {
  const ar = majLang() === 'ar';
  majEl('majTitle').textContent = ar ? 'اسأل الفخامة' : 'Ask Majestic';
  majEl('majSub').textContent = ar ? 'الفخامة للسيارات · عراد' : 'Majestic Cars · Arad';
  majEl('majSend').textContent = ar ? 'إرسال' : 'Send';
  majEl('majText').placeholder = ar ? 'اكتب سؤالك…' : 'Type your question…';
  majEl('majText').dir = ar ? 'rtl' : 'ltr';
  majEl('majChatPanel').dir = ar ? 'rtl' : 'ltr';
  const chips = ar
    ? [['كم سعر السيارة؟', 'الأسعار'], ['كيف التمويل عندكم؟', 'التمويل'], ['متى تفتحون؟', 'أوقات الدوام'], ['وين موقعكم؟', 'الموقع'], ['أبي أبيع سيارتي', 'بيع سيارتي'], ['عندكم سيارات مستعملة؟', 'سيارات مستعملة']]
    : [['How much is a car?', 'Prices'], ['How does financing work?', 'Financing'], ['When are you open?', 'Opening hours'], ['Where are you located?', 'Location'], ['I want to sell my car', 'Sell my car'], ['Do you have used cars?', 'Used cars']];
  majEl('majChips').innerHTML = chips.map(c => '<button onclick="majChip(this)" data-q="' + c[0].replace(/"/g, '&quot;') + '">' + c[1] + '</button>').join('');
}
function majChip(b) { majEl('majText').value = b.dataset.q; majChatSend(); }
function majAdd(cls, text) {
  const d = document.createElement('div');
  d.className = 'majMsg ' + cls; d.textContent = text;
  majEl('majMsgs').appendChild(d); majEl('majMsgs').scrollTop = 1e6;
  return d;
}
function majRender(res, q) {
  majAdd('bot', res.text);
  if (res.cars && res.cars.length) {
    const wrap = document.createElement('div'); wrap.className = 'majCars';
    wrap.innerHTML = res.cars.map(c => '<a class="majCar" href="' + ((c.cond === 'Used' || c.used) ? '/used/' : '/cars/') + c.id + '/">' + c.brand + ' ' + c.model + ' ' + c.year + '<span>' + c.trim + ' · ' + (majLang() === 'ar' ? 'السعر عند الاتصال' : 'Call for Price') + '</span></a>').join('');
    majEl('majMsgs').appendChild(wrap);
  }
  if (res.kind === 'price' || res.kind === 'handoff' || res.kind === 'fallback') {
    const ar = majLang() === 'ar';
    const b = document.createElement('div'); b.className = 'majBtns';
    b.innerHTML = '<a class="call" href="tel:+97317466663">' + (ar ? 'اتصال 17466663' : 'Call 17466663') + '</a>' +
      '<a class="wa" target="_blank" rel="noopener" href="https://wa.me/973' + res.wa + '">' + (ar ? 'واتساب' : 'WhatsApp') + ' ' + res.wa + '</a>';
    majEl('majMsgs').appendChild(b);
    if (res.kind === 'fallback') { try { fetch('/api/question', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q: q, lang: majLang() }), keepalive: true }).catch(() => {}); } catch (e) {} }
  }
  majEl('majMsgs').scrollTop = 1e6;
}
async function majChatSend() {
  const inp = majEl('majText'); const q = inp.value.trim(); if (!q) return;
  inp.value = ''; majLocalize();
  majAdd('me', q);
  const llm = await majAskLLM(q).catch(() => null);
  if (llm && llm.text) { majAdd('bot', llm.text); return; }
  const res = majBrain(q, majLang(), (window.SR_CATALOG || []).concat(window.SR_USED_CARS || []), new Date());
  majRender(res, q);
}
function majChatToggle() {
  const p = majEl('majChatPanel'); const open = p.classList.toggle('open');
  if (open) { majLocalize();
    if (!majGreeted) { majGreeted = true;
      majAdd('bot', majLang() === 'ar'
        ? 'هلا ومرحباً فيك في الفخامة للسيارات. اسألني عن أي سيارة، التمويل، أوقات الدوام، الباقة المشمولة، أو كيف تبيع سيارتك.'
        : 'Hello, and welcome to Majestic Cars. Ask me about any car, financing, our opening hours, the included package, or how to sell your car.');
    }
    setTimeout(() => majEl('majText').focus(), 60);
  }
}
