/* ==================================================================
   CẤU HÌNH HỆ THỐNG — file duy nhất cần quan tâm khi đổi URL máy chủ
   ------------------------------------------------------------------
   Khi nào cần sửa file này?
   • Chỉ khi URL Web App Apps Script thay đổi (ví dụ lỡ tạo "New
     deployment" mới trong Apps Script thay vì "New version").
   • Các chỉnh sửa giao diện (tên trường, ghi chú, màu sắc, nhãn...)
     KHÔNG cần đụng file này — chỉ cần sửa index.html / admin.html
     rồi upload lên GitHub là xong.
   ================================================================== */
window.CAU_HINH = {
  SCRIPT_URL: "https://script.google.com/macros/s/AKfycbzoSEKQvRleeR_dwchLtUk7VYjKvqY75958XBfAA70ILFCVJcgt7yqjOEi1C9wIqyPuxw/exec",
};

/* ------------------------------------------------------------------
   suaLoiFont(s): chữa chuỗi bị lỗi bảng mã (mojibake).
   Ví dụ "TrÆ°á»ng THCS" → "Trường THCS".
   Nguyên nhân: dữ liệu UTF-8 bị đọc nhầm bằng Windows-1252.
   Hàm chỉ chữa khi chuỗi thật sự là mojibake, ngược lại trả nguyên bản.
   ------------------------------------------------------------------ */
(function(){
  // bảng Windows-1252: mã unicode → byte gốc
  const BANG = {
    0x20AC:0x80, 0x201A:0x82, 0x0192:0x83, 0x201E:0x84, 0x2026:0x85, 0x2020:0x86,
    0x2021:0x87, 0x02C6:0x88, 0x2030:0x89, 0x0160:0x8A, 0x2039:0x8B, 0x0152:0x8C,
    0x017D:0x8E, 0x2018:0x91, 0x2019:0x92, 0x201C:0x93, 0x201D:0x94, 0x2022:0x95,
    0x2013:0x96, 0x2014:0x97, 0x02DC:0x98, 0x2122:0x99, 0x0161:0x9A, 0x203A:0x9B,
    0x0153:0x9C, 0x017E:0x9E, 0x0178:0x9F
  };
  function thanhByte(code){
    if (code < 0x100) return code;             // ASCII + Latin-1 + C1
    const b = BANG[code];
    return b === undefined ? -1 : b;
  }
  function coDauHieuLoi(s){
    // Ã Â Æ Ä Å hoặc cặp "â€", "áº", "á»" đặc trưng của mojibake
    return /\u00C3|\u00C2|\u00C6|\u00C4|\u00C5|\u00E2\u20AC|\u00E1\u00BA|\u00E1\u00BB/.test(s);
  }
  function giaiMotLan(s){
    const bytes = [];
    for (let i = 0; i < s.length; i++){
      const b = thanhByte(s.charCodeAt(i));
      if (b < 0) return s;                     // có ký tự không thuộc Windows-1252 → không phải mojibake
      bytes.push(b);
    }
    try {
      let out = '';
      const dec = new TextDecoder('utf-8', { fatal: false });
      for (let i = 0; i < bytes.length; i += 4096){
        out += dec.decode(new Uint8Array(bytes.slice(i, i + 4096)), { stream: i + 4096 < bytes.length });
      }
      return out;
    } catch (e){
      return s;
    }
  }
  window.suaLoiFont = function(s){
    s = String(s == null ? '' : s);
    if (!s || !coDauHieuLoi(s)) return s;
    let cur = s;
    // Chữa tối đa 2 lớp (dữ liệu có thể bị lỗi bảng mã 2 lần)
    for (let lan = 0; lan < 2; lan++){
      if (!coDauHieuLoi(cur)) break;
      const moi = giaiMotLan(cur);
      if (!moi || moi === cur) break;
      if (moi.indexOf('\uFFFD') >= 0) break;   // giải mã lỗi → giữ nguyên lớp trước
      cur = moi;
    }
    return cur;
  };
})();
