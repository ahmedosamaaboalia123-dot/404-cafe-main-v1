/**
 * DRW-S08: Thermal Receipt Document Adapter & ESC/POS Protocol Engine
 * Standard 80mm thermal receipt, vouchers (DRW-08), Z-Report, and ESC/POS Drawer Kick
 */

export const ESC_POS_COMMANDS = Object.freeze({
  INIT: Buffer.from([0x1b, 0x40]), // ESC @ - Initialize printer
  DRAWER_KICK_PIN2: Buffer.from([0x1b, 0x70, 0x00, 0x19, 0xfa]), // ESC p 0 25 250 - Pin 2 50ms pulse
  DRAWER_KICK_PIN5: Buffer.from([0x1b, 0x70, 0x01, 0x19, 0xfa]), // ESC p 1 25 250 - Pin 5 50ms pulse
  ALIGN_LEFT: Buffer.from([0x1b, 0x61, 0x00]),
  ALIGN_CENTER: Buffer.from([0x1b, 0x61, 0x01]),
  ALIGN_RIGHT: Buffer.from([0x1b, 0x61, 0x02]),
  EMPHASIZE_ON: Buffer.from([0x1b, 0x45, 0x01]),
  EMPHASIZE_OFF: Buffer.from([0x1b, 0x45, 0x00]),
  DOUBLE_HEIGHT_ON: Buffer.from([0x1b, 0x21, 0x10]),
  NORMAL_TEXT: Buffer.from([0x1b, 0x21, 0x00]),
  LINE_FEED: Buffer.from([0x0a]),
  CUT_FEED: Buffer.from([0x1d, 0x56, 0x41, 0x03]) // GS V 'A' 3 - Cut paper with 3-line feed
});

/**
 * Returns raw ESC/POS buffer for kicking the cash drawer
 */
export function buildDrawerKickBuffer(pin = 2) {
  return pin === 5 ? ESC_POS_COMMANDS.DRAWER_KICK_PIN5 : ESC_POS_COMMANDS.DRAWER_KICK_PIN2;
}

/**
 * Arabic Currency Tafqeet (Tafqeet in Egyptian Pounds and Piasters)
 */
export function tafqeetArabic(amount) {
  const num = Number(amount);
  if (isNaN(num) || num < 0) return 'صفر جنيه مصري';
  if (num === 0) return 'صفر جنيه مصري فقط لا غير';

  const parts = num.toFixed(2).split('.');
  const pounds = parseInt(parts[0], 10);
  const piasters = parseInt(parts[1], 10);

  const ones = [
    '',
    'واحد',
    'اثنان',
    'ثلاثة',
    'أربعة',
    'خمسة',
    'ستة',
    'سبعة',
    'ثمانية',
    'تسعة',
    'عشرة',
    'أحد عشر',
    'اثنا عشر',
    'ثلاثة عشر',
    'أربعة عشر',
    'خمسة عشر',
    'ستة عشر',
    'سبعة عشر',
    'ثمانية عشر',
    'تسعة عشر'
  ];

  const tens = [
    '',
    '',
    'عشرون',
    'ثلاثون',
    'أربعون',
    'خمسون',
    'ستون',
    'سبعون',
    'ثمانون',
    'تسعون'
  ];

  const hundreds = [
    '',
    'مائة',
    'مائتان',
    'ثلاثمائة',
    'أربعمائة',
    'خمسمائة',
    'ستمائة',
    'سبعمائة',
    'ثمانمائة',
    'تسعمائة'
  ];

  function convertGroup(n) {
    if (n === 0) return '';
    let res = '';
    const h = Math.floor(n / 100);
    const rem = n % 100;
    if (h > 0) {
      res += hundreds[h];
      if (rem > 0) res += ' و';
    }
    if (rem < 20) {
      res += ones[rem];
    } else {
      const o = rem % 10;
      const t = Math.floor(rem / 10);
      if (o > 0) res += ones[o] + ' و';
      res += tens[t];
    }
    return res;
  }

  function convertThousands(n) {
    if (n === 0) return 'صفر';
    let res = '';
    const thousands = Math.floor(n / 1000);
    const remainder = n % 1000;

    if (thousands > 0) {
      if (thousands === 1) res += 'ألف';
      else if (thousands === 2) res += 'ألفان';
      else if (thousands >= 3 && thousands <= 10) res += ones[thousands] + ' آلاف';
      else res += convertGroup(thousands) + ' ألف';

      if (remainder > 0) res += ' و';
    }

    if (remainder > 0) {
      res += convertGroup(remainder);
    }
    return res;
  }

  let text = '';
  if (pounds > 0) {
    text += convertThousands(pounds);
    if (pounds === 1) text = 'جنيه مصري واحد';
    else if (pounds === 2) text = 'جنيهان مصريان';
    else if (pounds >= 3 && pounds <= 10) text += ' جنيهات مصرية';
    else text += ' جنيهاً مصرياً';
  }

  if (piasters > 0) {
    if (pounds > 0) text += ' و';
    text += convertGroup(piasters);
    if (piasters === 1) text += ' قرش واحد';
    else if (piasters === 2) text += ' قرشان';
    else if (piasters >= 3 && piasters <= 10) text += ' قروش';
    else text += ' قرشاً';
  }

  return `${text.trim()} فقط لا غير`;
}

/**
 * Builds structured JSON for an 80mm Cash Movement Voucher (DRW-08)
 */
export function buildMovementVoucherPayload(transaction, shift = {}, brand = {}) {
  const isIn = transaction.direction === 'IN' || transaction.type === 'PAYIN';
  const amountStr = typeof transaction.amount?.toString === 'function'
    ? transaction.amount.toString()
    : String(transaction.amount || '0');

  const seqNo = transaction.sequenceNo != null ? transaction.sequenceNo : 1;
  const voucherType = isIn ? 'سند قبض نقدية (PAY-IN)' : 'سند صرف نقدية (PAY-OUT)';

  return {
    docType: 'MOVEMENT_VOUCHER',
    brand: {
      name: brand.name || '404 COFFEE',
      branch: brand.branch || 'الفرع الرئيسي',
      taxNumber: brand.taxNumber || '310-845-920',
      address: brand.address || 'القاهرة - مصر'
    },
    voucher: {
      voucherNumber: `VCH-${String(shift.shiftNo || '0000').replace(/^[^\d]+/, '')}-${String(seqNo).padStart(4, '0')}`,
      sequenceNo: seqNo,
      shiftId: String(shift._id || shift.id || transaction.shiftId || ''),
      shiftNo: shift.shiftNo || 'SH-000001',
      type: isIn ? 'IN' : 'OUT',
      typeLabel: voucherType,
      date: transaction.recordedAt || transaction.createdAt || new Date(),
      accountingClass: transaction.accountingClass || 'MANUAL',
      paymentMethod: transaction.paymentMethod || 'CASH',
      amount: amountStr,
      amountInWords: tafqeetArabic(amountStr),
      description: transaction.description || '—',
      reason: transaction.reason || null,
      balanceAfter: transaction.balanceAfter ? transaction.balanceAfter.toString() : null,
      recordedBy: transaction.recordedBy ? String(transaction.recordedBy) : null,
      sourceType: transaction.sourceType || 'MANUAL',
      sourceId: transaction.sourceId || null
    },
    signatures: {
      cashier: 'توقيع أمين الصندوق / الكاشير: ........................',
      recipient: isIn
        ? 'توقيع المودع / المسلّم: ........................'
        : 'توقيع المستلم / المعتمد: ........................'
    },
    footerNote: 'وثيقة صرف/قبض نقدية معتمدة وفق المعايير المحاسبية - كافيه 404'
  };
}

/**
 * Generates continuous-roll 80mm HTML printable view for movement voucher (DRW-U06 / DRW-U13)
 */
export function buildMovementVoucherHtml(voucherData) {
  const v = voucherData.voucher;
  const b = voucherData.brand;
  const isIn = v.type === 'IN';

  return `
<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="utf-8">
  <title>${v.typeLabel} - ${v.voucherNumber}</title>
  <style>
    @page { size: 80mm auto; margin: 0; }
    body {
      width: 80mm;
      margin: 0;
      padding: 4mm 3mm;
      box-sizing: border-box;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Courier New", monospace;
      font-size: 11px;
      line-height: 1.35;
      color: #000000;
      background: #ffffff;
    }
    .sheet { width: 74mm; margin: 0 auto; }
    .header { text-align: center; border-bottom: 1px dashed #000; padding-bottom: 3mm; margin-bottom: 3mm; }
    .brand { font-size: 16px; font-weight: 900; letter-spacing: 0.5px; }
    .subhead { font-size: 10px; margin-top: 1mm; color: #333; }
    .title { font-size: 13px; font-weight: 800; margin: 3mm 0 1mm; padding: 2px 0; background: #000; color: #fff; text-align: center; }
    .num { font-variant-numeric: tabular-nums; font-family: "Courier New", monospace; }
    .meta-table { width: 100%; border-collapse: collapse; margin-bottom: 3mm; }
    .meta-table td { padding: 1.5mm 0; vertical-align: top; }
    .meta-label { font-weight: 700; width: 35%; color: #222; }
    .meta-val { font-weight: 600; width: 65%; }
    .amount-box {
      border: 2px solid #000;
      padding: 3mm 2mm;
      text-align: center;
      margin: 3mm 0;
      background: #fbfbfb;
    }
    .amount-val { font-size: 18px; font-weight: 900; }
    .amount-words { font-size: 10px; font-weight: 700; margin-top: 1.5mm; line-height: 1.25; }
    .signatures { margin-top: 5mm; border-top: 1px dashed #000; padding-top: 3mm; }
    .sig-line { margin-top: 5mm; font-size: 10px; }
    .footer { text-align: center; font-size: 9px; margin-top: 5mm; border-top: 1px dotted #999; padding-top: 2mm; }
  </style>
</head>
<body onload="window.print()">
  <div class="sheet">
    <div class="header">
      <div class="brand">${b.name}</div>
      <div class="subhead">${b.branch} | س.ت: ${b.taxNumber}</div>
      <div class="title">${v.typeLabel}</div>
      <div style="font-size: 10px; margin-top: 2mm;" class="num">رقم السند: <strong>${v.voucherNumber}</strong></div>
      <div style="font-size: 9.5px; margin-top: 1mm;" class="num">${new Date(v.date).toLocaleString('ar-EG')}</div>
    </div>

    <table class="meta-table">
      <tr>
        <td class="meta-label">الوردية:</td>
        <td class="meta-val num">${v.shiftNo}</td>
      </tr>
      <tr>
        <td class="meta-label">التصنيف:</td>
        <td class="meta-val">${v.accountingClass}</td>
      </tr>
      <tr>
        <td class="meta-label">طريقة الدفع:</td>
        <td class="meta-val">${v.paymentMethod}</td>
      </tr>
      <tr>
        <td class="meta-label">البيان:</td>
        <td class="meta-val">${v.description}</td>
      </tr>
      ${v.reason ? `<tr><td class="meta-label">السبب / التبرير:</td><td class="meta-val">${v.reason}</td></tr>` : ''}
      ${v.balanceAfter ? `<tr><td class="meta-label">رصيد الدرج بعده:</td><td class="meta-val num">${v.balanceAfter} ج.م</td></tr>` : ''}
    </table>

    <div class="amount-box">
      <div class="amount-val num">${v.amount} ج.م</div>
      <div class="amount-words">${v.amountInWords}</div>
    </div>

    <div class="signatures">
      <div class="sig-line">${voucherData.signatures.cashier}</div>
      <div class="sig-line">${voucherData.signatures.recipient}</div>
    </div>

    <div class="footer">
      ${voucherData.footerNote}
    </div>
  </div>
</body>
</html>
  `.trim();
}

/**
 * Builds Raw ESC/POS Buffer for network/bridge thermal printers
 */
export function buildMovementVoucherEscPos(voucherData, options = {}) {
  const v = voucherData.voucher;
  const b = voucherData.brand;
  const kickDrawer = options.kickDrawer ?? (v.type === 'IN' || v.type === 'OUT');

  const chunks = [];

  // Initialize
  chunks.push(ESC_POS_COMMANDS.INIT);

  // Kick drawer if requested (DRW-S08 cross-module)
  if (kickDrawer) {
    chunks.push(buildDrawerKickBuffer(options.drawerPin || 2));
  }

  // Header & Brand
  chunks.push(ESC_POS_COMMANDS.ALIGN_CENTER);
  chunks.push(ESC_POS_COMMANDS.EMPHASIZE_ON);
  chunks.push(ESC_POS_COMMANDS.DOUBLE_HEIGHT_ON);
  chunks.push(Buffer.from(`${b.name}\n`, 'utf8'));
  chunks.push(ESC_POS_COMMANDS.NORMAL_TEXT);
  chunks.push(Buffer.from(`${b.branch}\n`, 'utf8'));
  chunks.push(Buffer.from('--------------------------------\n', 'ascii'));

  // Title
  chunks.push(ESC_POS_COMMANDS.EMPHASIZE_ON);
  chunks.push(Buffer.from(`*** ${v.typeLabel} ***\n`, 'utf8'));
  chunks.push(ESC_POS_COMMANDS.EMPHASIZE_OFF);
  chunks.push(Buffer.from(`No: ${v.voucherNumber}\n`, 'ascii'));
  chunks.push(Buffer.from(`Date: ${new Date(v.date).toISOString().slice(0, 19).replace('T', ' ')}\n`, 'ascii'));
  chunks.push(Buffer.from('--------------------------------\n', 'ascii'));

  // Content Left-aligned
  chunks.push(ESC_POS_COMMANDS.ALIGN_LEFT);
  chunks.push(Buffer.from(`Shift: ${v.shiftNo}\n`, 'ascii'));
  chunks.push(Buffer.from(`Class: ${v.accountingClass}\n`, 'utf8'));
  chunks.push(Buffer.from(`Method: ${v.paymentMethod}\n`, 'ascii'));
  chunks.push(Buffer.from(`Desc: ${v.description}\n`, 'utf8'));
  if (v.reason) chunks.push(Buffer.from(`Reason: ${v.reason}\n`, 'utf8'));
  chunks.push(Buffer.from('--------------------------------\n', 'ascii'));

  // Amount Box Centered
  chunks.push(ESC_POS_COMMANDS.ALIGN_CENTER);
  chunks.push(ESC_POS_COMMANDS.EMPHASIZE_ON);
  chunks.push(ESC_POS_COMMANDS.DOUBLE_HEIGHT_ON);
  chunks.push(Buffer.from(`AMOUNT: ${v.amount} EGP\n`, 'ascii'));
  chunks.push(ESC_POS_COMMANDS.NORMAL_TEXT);
  chunks.push(ESC_POS_COMMANDS.EMPHASIZE_OFF);
  chunks.push(Buffer.from(`(${v.amountInWords})\n`, 'utf8'));
  chunks.push(Buffer.from('--------------------------------\n', 'ascii'));

  // Signatures
  chunks.push(ESC_POS_COMMANDS.ALIGN_LEFT);
  chunks.push(Buffer.from('Cashier: ____________________\n\n', 'ascii'));
  chunks.push(Buffer.from('Recipient: __________________\n\n', 'ascii'));

  // Cut feed
  chunks.push(ESC_POS_COMMANDS.CUT_FEED);

  return Buffer.concat(chunks);
}
