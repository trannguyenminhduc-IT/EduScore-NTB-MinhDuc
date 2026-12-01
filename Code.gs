/**
 * ============================================================================
 *  BACKEND TRA CỨU ĐIỂM v2.0 — TRƯỜNG THCS NGUYỄN THÁI BÌNH
 * ============================================================================
 *  MÔ HÌNH PHÂN TÁN (mỗi giáo viên 1 tab, hệ thống tự gộp):
 *
 *    GV Toán 8A1 ─┐  GV Văn 8A1 ─┐  GV Toán 8A2 ─┐   (mỗi GV nhập tab riêng
 *                 │               │               │    "Lớp-Môn" trong CÙNG
 *                 ▼               ▼               ▼    một Google Sheet)
 *           [Tab 8A1-Toán]  [Tab 8A1-Ngữ văn]  [Tab 8A2-Toán]
 *                 └───────────────┼───────────────┘
 *                        onEdit đánh dấu "có thay đổi"
 *                                 ▼
 *              Đồng bộ tự động (mỗi 5 phút) hoặc "Đồng bộ ngay"
 *                                 ▼
 *        [Tab DIEM_TONG] — lưu theo thứ tự KHỐI → LỚP → MÔN
 *                                 ▼
 *                  Trang index.html tra cứu theo mã định danh
 *
 *  TRANG QUẢN TRỊ admin.html (đăng nhập bằng mật khẩu):
 *    - Quản lý danh mục khối/lớp/môn/GV (tự tạo tab + khóa tab cho GV)
 *    - Chỉnh cấu hình trang công khai (tên trường, học kỳ, ghi chú...)
 *    - Đồng bộ ngay, đổi mật khẩu admin
 *
 *  CÁC BƯỚC TRIỂN KHAI (chi tiết HUONG-DAN.md):
 *    1. Tạo Google Sheet trung tâm → dán ID vào SHEET_ID bên dưới.
 *    2. Tạo Apps Script → dán file này → chạy caiDatHeThong() MỘT LẦN
 *       (tạo tab mẫu + mật khẩu admin mặc định + cài trigger tự động).
 *    3. Deploy → Web app (Execute as: Me, Access: Anyone) → copy URL
 *       điền vào SCRIPT_URL của index.html và admin.html.
 *    4. Chia sẻ Sheet trung cấp cho giáo viên với quyền "Trình chỉnh sửa";
 *       mỗi GV chỉ sửa được tab của mình (đã khóa bằng Protection).
 * ============================================================================
 */

/* ========================= CẤU HÌNH ========================= */

// ID Google Sheet trung tâm (từ URL: docs.google.com/spreadsheets/d/<ID>/edit)
const SHEET_ID = '1Bg7Iw9NidXyT_0407Vs_fs5UoGnsmAvXX7KXf-mcrvA';

const TAB = {
  DANH_MUC:  'DANH_MUC',   // Khoi|Lop|Mon|GiaoVien|Email|TabName|HocKy|SoHS|CapNhatCuoi|GhiChu
  DIEM_TONG: 'DIEM_TONG',  // Khoi|Lop|Mon|GiaoVien|HocKy|NamHoc|MaDinhDanh|HoTen|LoaiDiem|DiemSo|CapNhat
  HOSO:      'HOSO',       // MaDinhDanh|HoTen|NgaySinh|Lop|GVCN
  META:      'META',       // Khoa|GiaTri
  GVCN:      'GVCN',       // Lop|GVCN|Email|DienThoai — danh sách giáo viên chủ nhiệm theo lớp
  NHAT_KY:   'NHAT_KY',    // ThoiGian|HanhDong|ChiTiet|SoDong|Nguoi
};

const CAU_HINH_MAC_DINH = {
  TEN_TRUONG:  'Trường THCS Nguyễn Thái Bình',
  PHU_DE:      'Cổng tra cứu kết quả học tập',
  HOC_KY:      'Học kỳ 1 — Năm học 2026-2027',
  HOC_KY_LOC:  'HK1',
  NAM_HOC:     '2026-2027',
  GUI_EMAIL:   'false',
  GHI_CHU:     'Mã định danh gồm các chữ số do giáo viên chủ nhiệm cung cấp',
};

const CACHE_GIAY   = 600;  // bộ đệm kết quả tra cứu: 10 phút
const TOKEN_GIAY   = 6 * 3600; // phiên đăng nhập admin: 6 giờ
const TRANH_GIAY   = 5;    // mỗi mã định danh nghỉ 5 giây giữa 2 lượt tra
const GIOI_HAN_NGAY = 50000; // hạn mức an toàn cho cả trường (trước đây 5000 dễ chặn oan)
const MAT_KHAU_MAC_DINH = 'ntb2026'; // đổi ngay ở trang admin sau khi triển khai

/* ========================= ROUTER CHÍNH ========================= */

function doGet(e) {
  const p = (e && e.parameter) || {};
  try {
    if (p.action === 'config')     return json(layCauHinhCongKhai());
    if (p.action === 'login')      return json(dangNhapAdmin(p.pw || ''));
    if (p.action === 'dashboard')  return json(canBo(p.token, layDashboard));
    if (p.action === 'auditLog')   return json(canBo(p.token, layNhatKy));
    if (p.action === 'backupJson') return json(canBo(p.token, xuatBackupJson));
    if (p.action === 'exportCsv')  return json(canBo(p.token, () => xuatCsv(p.tab || '')));
    if (p.action === 'gvcnVerify') return json(canBo(p.token, () => xacMinhGvcn(p.text || '')));
    if (p.id)                      return json(traCuu(p.id, p.dob || ''));
    return json({ error: 'Thiếu tham số truy vấn.' });
  } catch (err) {
    console.error(err);
    return json({ error: 'Hệ thống đang bận, vui lòng thử lại sau ít phút.' });
  }
}

function doPost(e) {
  const p = (e && e.parameter) || {};
  try {
    switch (p.action) {
      case 'login':          return json(dangNhapAdmin(p.pw || ''));
      case 'registrySave':   return json(canBo(p.token, () => luuDanhMuc(anJson(p.data))));
      case 'registryDelete': return json(canBo(p.token, () => xoaDanhMuc(p.tabName, p.xoaTab === '1')));
      case 'configSave':     return json(canBo(p.token, () => luuCauHinh(anJson(p.data))));
      case 'syncNow':        return json(canBo(p.token, () => dongBoTatCa(true)));
      case 'fixFont':        return json(canBo(p.token, () => ({ ok: true, msg: suaLoiFontToanBo() })));
      case 'napDiem':        return json(canBo(p.token, () => napDiemTuFile(anJson(p.data))));
      case 'changePassword': return json(canBo(p.token, () => doiMatKhau(p.oldPw || '', p.newPw || '')));
      case 'gvcnSave':       return json(canBo(p.token, () => luuGvcn(p.text || '')));
      case 'gvcnVerify':     return json(canBo(p.token, () => xacMinhGvcn(p.text || '')));
      case 'xoaToanBoDiem':  return json(canBo(p.token, xoaToanBoDiem));
      case 'backupDrive':    return json(canBo(p.token, saoLuuDrive));
      case 'restoreBackup':  return json(canBo(p.token, () => khoiPhuc(anJson(p.data))));
      default: return json({ error: 'Không rõ yêu cầu.' });
    }
  } catch (err) {
    console.error(err);
    return json({ error: 'Thao tác thất bại: ' + (err && err.message ? err.message : 'lỗi không xác định') });
  }
}

/* ========================= 1) TRA CỨU CÔNG KHAI ========================= */

const THONG_BAO_SAI = 'Mã định danh hoặc ngày sinh không đúng. Nếu hồ sơ chưa có ngày sinh, vui lòng liên hệ giáo viên chủ nhiệm.';

function traCuu(idRaw, dobRaw) {
  const id = normId(idRaw);
  if (!id) return { error: 'Vui lòng cung cấp mã định danh học sinh.' };
  if (!/^[\dA-Za-z]{8,20}$/.test(id)) return { error: 'Mã định danh không hợp lệ (thường gồm 10–12 chữ số).' };

  // 1) Chưa nhập ngày sinh → yêu cầu xác minh. KHÔNG mở Sheet ở bước này:
  //    vừa nhanh hơn hẳn, vừa không để lộ mã nào đang tồn tại trong hệ thống.
  const dobNhap = chuanHoaNgay(dobRaw || '');
  if (!dobNhap) {
    return { ok: false, needVerify: true, message: 'Vui lòng nhập ngày sinh (dd/mm/yyyy) để xác minh.' };
  }

  const ss = moSheet();
  const hosoRow = timHocSinhRaw(ss, id);
  const dobHs = hosoRow ? chuanHoaNgay(hosoRow['NgaySinh'] || '') : '';
  const cache = CacheService.getScriptCache();
  const khoaSai = 'SAI_DOB:' + id;

  // 2) Sai mã / hồ sơ thiếu ngày sinh / sai ngày sinh → DÙNG CHUNG một thông báo
  //    (chống dò mã định danh; hồ sơ thiếu ngày sinh bị chặn hẳn — an toàn hơn là cho qua)
  if (!hosoRow || !dobHs || dobNhap !== dobHs) {
    const soSai = Number(cache.get(khoaSai) || '0') + 1;
    cache.put(khoaSai, String(soSai), 600);
    if (soSai > 10) {
      return { ok: false, needVerify: true, error: 'Bạn nhập sai quá nhiều lần. Vui lòng thử lại sau 10 phút hoặc liên hệ giáo viên chủ nhiệm.' };
    }
    return { ok: false, needVerify: true, error: THONG_BAO_SAI };
  }

  // 3) Đã xác minh đúng → chống spam rồi mới trả điểm
  const loiSpam = chongSpam(id);
  if (loiSpam) return { error: loiSpam };
  cache.remove(khoaSai);

  const hoso = chuyenHosoProfile(ss, hosoRow);
  const meta = docMeta(ss);
  const namHocLoc = meta.NAM_HOC || CAU_HINH_MAC_DINH.NAM_HOC;
  const hocKyLoc = meta.HOC_KY_LOC || CAU_HINH_MAC_DINH.HOC_KY_LOC;

  const theHe = (PropertiesService.getScriptProperties().getProperty('CACHE_GEN') || '0');
  const cacheKey = 'G' + theHe + ':HS:' + id + ':' + namHocLoc + ':' + hocKyLoc;
  const cached = cache.get(cacheKey);
  if (cached) return JSON.parse(cached);

  const payload = {
    ok: true,
    namHoc: namHocLoc,
    capNhat: meta.CAP_NHAT ? ('Dữ liệu cập nhật: ' + meta.CAP_NHAT) : ('Học kỳ: ' + meta.HOC_KY),
    hocKy: meta.HOC_KY,
    data: { profile: hoso, subjects: docDiemTong(ss, id, hocKyLoc, namHocLoc) },
  };
  cache.put(cacheKey, JSON.stringify(payload), CACHE_GIAY);
  return payload;
}

function docDiemTong(ss, id, hocKyLoc, namHocLoc) {
  const rows = docSheet(ss, TAB.DIEM_TONG);
  const hkLoc = chuanHoaHocKy(hocKyLoc);
  const nhLoc = chuanHoaNamHoc(namHocLoc);
  const subjects = {};
  rows.forEach(function (r) {
    // Bảng cũ 10 cột (chưa có NamHoc) bị lệch 1 cột so với bảng 11 cột hiện tại
    const coNamHoc = Number(r.__n || 11) >= 11;
    if (!khopMa(layCot(r, 'MaDinhDanh', coNamHoc ? 6 : 5), id)) return;
    const hk = chuanHoaHocKy(layCot(r, 'HocKy', 4));
    if (hkLoc && hk && hk !== hkLoc) return;
    const nh = coNamHoc ? chuanHoaNamHoc(layCot(r, 'NamHoc', 5)) : '';
    if (nhLoc && nh && nh !== nhLoc) return;
    const mon = chuanHoaMon(layCot(r, 'Mon', 2)) || 'Khác';
    const diem = layCot(r, 'DiemSo', coNamHoc ? 9 : 8) || '';
    const loai = layCot(r, 'LoaiDiem', coNamHoc ? 8 : 7) || '';
    if (diem === '' && !loai) return;
    if (!subjects[mon]) subjects[mon] = [];
    subjects[mon].push({ loaiDiem: loai || 'Điểm', diemSo: diem });
  });
  // Trả về theo đúng thứ tự môn chương trình (kể cả với dữ liệu cũ đã lưu)
  const sapXep = Object.keys(subjects).sort(function (a, b) {
    return thuTuMon(a) - thuTuMon(b) || a.localeCompare(b, 'vi');
  });
  const ketQua = {};
  sapXep.forEach(function (m) { ketQua[m] = subjects[m]; });
  return ketQua;
}

function timHocSinhRaw(ss, id) {
  const rows = docSheet(ss, TAB.HOSO);
  for (let i = 0; i < rows.length; i++) {
    if (khopMa(layCot(rows[i], 'MaDinhDanh', 0), id)) return rows[i];
  }
  return null;
}

function chuyenHosoProfile(ss, row) {
  if (!row) return null;
  const id = row['MaDinhDanh'];
  const p = {};
  if (row['HoTen'])    p['HoTen'] = suaLoiFont(row['HoTen']);
  if (row['NgaySinh']) p['NgaySinh'] = row['NgaySinh'];
  if (row['Lop'])      p['Lop'] = row['Lop'];
  if (row['GVCN'])     p['GVCN'] = suaLoiFont(row['GVCN']);
  if (p['Lop']) {
    try {
      const ct = docGvcnChiTiet(ss)[p['Lop']];
      if (ct) {
        if (!p['GVCN'] && ct.ten) p['GVCN'] = ct.ten;
        if (ct.phone) p['SDT_GVCN'] = ct.phone;
        if (ct.email) p['Email_GVCN'] = ct.email;
      }
    } catch (e) {}
  }
  if (!p['GVCN'] && p['Lop']) {
    try {
      const gvcn = docGvcn(ss)[p['Lop']];
      if (gvcn) p['GVCN'] = gvcn;
    } catch (e) {}
  }
  p['MaDinhDanh'] = row['MaDinhDanh'] || id;
  return p;
}

function timHocSinh(ss, id) {
  const row = timHocSinhRaw(ss, id);
  return row ? chuyenHosoProfile(ss, row) : null;
}

/* ---- Danh sách GVCN theo lớp (tab GVCN: Lop|GVCN) ---- */

function docGvcn(ss) {
  const map = {};
  docSheet(ss, TAB.GVCN).forEach(function (r) {
    const lop = String(r['Lop'] || '').trim();
    if (lop) map[lop] = suaLoiFont(String(r['GVCN'] || '').trim());
  });
  return map;
}

/**
 * Tách 1 dòng phân công chủ nhiệm → { lop, gv, email, phone }
 * Chấp nhận: tab (dán từ Excel), dấu |, hoặc "6A1 - Tên GV".
 */
function tachDongGvcn(line) {
  line = String(line == null ? '' : line).replace(/\u00A0/g, ' ').trim();
  if (!line) return null;
  let parts;
  if (line.indexOf('\t') >= 0) {
    parts = line.split('\t');
  } else if (line.indexOf('|') >= 0) {
    parts = line.split('|');
  } else {
    const m = line.match(/^(\S+)\s*[-–—,:;]\s*(.+)$/);
    if (m) {
      parts = [m[1], m[2]];
    } else {
      const m2 = line.match(/^(\d{1,2}[A-Za-zĐđ][^\s]*)\s+(.+)$/);
      if (!m2) return null;
      parts = [m2[1], m2[2]];
    }
  }
  parts = parts.map(function (p) { return String(p == null ? '' : p).replace(/\s+/g, ' ').trim(); });
  const lop = parts[0] || '';
  const gv = parts[1] || '';
  const email = parts[2] || '';
  const phone = parts[3] || '';
  if (!lop || !gv) return null;
  // bỏ dòng tiêu đề và dòng tổng cộng
  const lopKey = boDau(lop).toLowerCase().trim();
  const gvKey = boDau(gv).toLowerCase().trim();
  if (!/\d/.test(lop)) return null;
  if (/^(lop|stt|tt)$/.test(lopKey)) return null;
  if (/^(gvcn|giao vien|ho ten|ho va ten|ten giao vien)$/.test(gvKey)) return null;
  if (/^tong/.test(lopKey)) return null;
  return { lop: lop, gv: suaLoiFont(gv), email: email, phone: phone };
}

/** Nhận văn bản nhiều dòng dạng "8A1 - Trần Văn B" hoặc dán từ Excel (tab) */
function luuGvcn(text) {
  const ss = moSheet();
  damBaoCotGvcn(ss);
  const sh = taoTabVoiHeader(ss, TAB.GVCN, ['Lop', 'GVCN', 'Email', 'DienThoai']);
  const dong = [];
  String(text || '').split(/\r?\n/).forEach(function (line) {
    const d = tachDongGvcn(line);
    if (d) dong.push([d.lop, d.gv, d.email, d.phone]);
  });
  if (!dong.length) {
    return { error: 'Không đọc được dòng nào hợp lệ. Mỗi dòng cần dạng: 8A1 | Tên giáo viên | email | số điện thoại' };
  }
  sh.clearContents();
  sh.getRange(1, 1, 1, 4).setValues([['Lop', 'GVCN', 'Email', 'DienThoai']]);
  sh.getRange(1, 1, 1, 4).setFontWeight('bold').setBackground('#dbeafe');
  if (dong.length) sh.getRange(2, 1, dong.length, 4).setValues(dong);
  sh.setFrozenRows(1);
  bumpTheHe();
  ghiNhatKy('GVCN', 'Cập nhật danh sách giáo viên chủ nhiệm', dong.length);
  return { ok: true, msg: 'Đã lưu danh sách GVCN cho ' + dong.length + ' lớp.', soLop: dong.length };
}

/** Xóa toàn bộ điểm (tab DIEM_TONG) — giữ lại hồ sơ học sinh */
function xoaToanBoDiem() {
  const ss = moSheet();
  const shDt = ss.getSheetByName(TAB.DIEM_TONG);
  if (shDt) {
    shDt.clearContents();
    shDt.getRange(1, 1, 1, 11).setValues([['Khoi', 'Lop', 'Mon', 'GiaoVien', 'HocKy', 'NamHoc', 'MaDinhDanh', 'HoTen', 'LoaiDiem', 'DiemSo', 'CapNhat']]);
    shDt.getRange(1, 1, 1, 11).setFontWeight('bold').setBackground('#dbeafe');
    shDt.setFrozenRows(1);
  }
  bumpTheHe();
  ghiMeta(ss, 'CAP_NHAT', Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy HH:mm') + ' (đã xóa toàn bộ điểm)');
  ghiNhatKy('Xóa điểm', 'Xóa toàn bộ điểm học sinh', '');
  return { ok: true, msg: 'Đã xóa TOÀN BỘ điểm. Hồ sơ học sinh (HOSO) được giữ nguyên.' };
}

/* ========================= 2) CẤU HÌNH CÔNG KHAI ========================= */

/* ---- Chữa chuỗi bị lỗi bảng mã (mojibake) do UTF-8 bị đọc bằng Windows-1252 ---- */
const BANG_CP1252 = {
  0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85, 0x2020: 0x86,
  0x2021: 0x87, 0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A, 0x2039: 0x8B, 0x0152: 0x8C,
  0x017D: 0x8E, 0x2018: 0x91, 0x2019: 0x92, 0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95,
  0x2013: 0x96, 0x2014: 0x97, 0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B,
  0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F,
};
function coDauHieuLoiFont(s) {
  return /[\u00C3\u00C2\u00C6\u00C4\u00C5]/.test(s) ||
         s.indexOf('\u00E2\u20AC') >= 0 ||
         s.indexOf('\u00E1\u00BA') >= 0 ||
         s.indexOf('\u00E1\u00BB') >= 0;
}
function giaiUtf8(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length;) {
    const b0 = bytes[i];
    if (b0 < 0x80) { out += String.fromCharCode(b0); i++; continue; }
    let n = 0, cp = 0;
    if ((b0 & 0xE0) === 0xC0) { n = 1; cp = b0 & 0x1F; }
    else if ((b0 & 0xF0) === 0xE0) { n = 2; cp = b0 & 0x0F; }
    else if ((b0 & 0xF8) === 0xF0) { n = 3; cp = b0 & 0x07; }
    else return null;
    if (i + n >= bytes.length) return null;
    for (let k = 1; k <= n; k++) {
      const bk = bytes[i + k];
      if ((bk & 0xC0) !== 0x80) return null;
      cp = (cp << 6) | (bk & 0x3F);
    }
    if (cp > 0x10FFFF) return null;
    out += String.fromCodePoint(cp);
    i += n + 1;
  }
  return out;
}
/** Giải một lượt: coi chuỗi là các byte Windows-1252 rồi đọc lại bằng UTF-8 */
function giaiMotLanMojibake(s) {
  const bytes = [];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    let b = -1;
    if (c < 0x100) b = c;
    else if (BANG_CP1252[c] !== undefined) b = BANG_CP1252[c];
    if (b < 0) return s;
    bytes.push(b);
  }
  try {
    const out = giaiUtf8(bytes);
    if (!out || out.indexOf('\uFFFD') >= 0) return s;
    return out;
  } catch (e) {
    return s;
  }
}

/**
 * Chữa chuỗi bị lỗi bảng mã. Chạy tối đa 2 lượt để xử lý cả trường hợp
 * bị lỗi 2 lần liên tiếp (ví dụ "ToÃƒÂ¡n" → "ToÃ¡n" → "Toán").
 */
function suaLoiFont(s) {
  s = String(s == null ? '' : s);
  if (!s || !coDauHieuLoiFont(s)) return s;
  let cur = s;
  for (let lan = 0; lan < 2; lan++) {
    if (!coDauHieuLoiFont(cur)) break;
    const moi = giaiMotLanMojibake(cur);
    if (!moi || moi === cur) break;
    cur = moi;
  }
  return cur;
}

function sachVanBan(s, fallback) {
  s = suaLoiFont(String(s || '').trim());
  if (!s) return fallback;
  // Nếu vẫn còn dấu hiệu lỗi mã hóa (mojibake) thì dùng giá trị mặc định
  if (coDauHieuLoiFont(s)) return fallback;
  return s;
}
function layCauHinhCongKhai() {
  const meta = docMeta(moSheet());
  return {
    ok: true,
    tenTruong: sachVanBan(meta.TEN_TRUONG, CAU_HINH_MAC_DINH.TEN_TRUONG),
    phuDe:     sachVanBan(meta.PHU_DE, CAU_HINH_MAC_DINH.PHU_DE),
    hocKy:     sachVanBan(meta.HOC_KY, CAU_HINH_MAC_DINH.HOC_KY),
    namHoc:    meta.NAM_HOC || CAU_HINH_MAC_DINH.NAM_HOC,
    capNhat:   meta.CAP_NHAT || '',
    ghiChu:    sachVanBan(meta.GHI_CHU, CAU_HINH_MAC_DINH.GHI_CHU),
  };
}

/* ========================= 3) XÁC THỰC ADMIN ========================= */

function dangNhapAdmin(pw) {
  const cache = CacheService.getScriptCache();
  const soSai = Number(cache.get('SAI_MK') || '0');
  if (soSai >= 5) return { error: 'Đã khóa tạm thời do nhập sai nhiều lần. Thử lại sau 10 phút.' };

  const props = PropertiesService.getScriptProperties();
  let dung = props.getProperty('ADMIN_PASSWORD');
  if (!dung) { dung = MAT_KHAU_MAC_DINH; props.setProperty('ADMIN_PASSWORD', dung); }

  if (pw !== dung) {
    cache.put('SAI_MK', String(soSai + 1), 600);
    return { error: 'Mật khẩu không đúng.' };
  }
  cache.remove('SAI_MK');
  const token = Utilities.getUuid();
  cache.put('ADMTOK:' + token, '1', TOKEN_GIAY);
  try { ghiNhatKy('Đăng nhập', 'Đăng nhập quản trị thành công', ''); } catch (e) {}
  return { ok: true, token: token, macDinh: dung === MAT_KHAU_MAC_DINH };
}

function kiemTraToken(token) {
  return !!(token && CacheService.getScriptCache().get('ADMTOK:' + token));
}

function canBo(token, fn) {
  if (!kiemTraToken(token)) return { error: 'PHIEN_HET_HAN' };
  return fn();
}

function doiMatKhau(oldPw, newPw) {
  if (String(newPw).length < 6) return { error: 'Mật khẩu mới phải từ 6 ký tự trở lên.' };
  const props = PropertiesService.getScriptProperties();
  const dung = props.getProperty('ADMIN_PASSWORD') || MAT_KHAU_MAC_DINH;
  if (oldPw !== dung) return { error: 'Mật khẩu hiện tại không đúng.' };
  props.setProperty('ADMIN_PASSWORD', newPw);
  ghiNhatKy('Mật khẩu', 'Đổi mật khẩu quản trị', '');
  return { ok: true, msg: 'Đã đổi mật khẩu admin.' };
}

/* ========================= 4) DASHBOARD ADMIN ========================= */

function layDashboard() {
  const ss = moSheet();
  const dm = docDanhMuc(ss);
  const meta = docMeta(ss);

  // Thống kê được đệm 2 phút — tự mất hiệu lực mỗi khi dữ liệu thay đổi (CACHE_GEN tăng)
  const props = PropertiesService.getScriptProperties();
  const cache = CacheService.getScriptCache();
  const khoaDash = 'DASH:' + (props.getProperty('CACHE_GEN') || '0');
  let thongKe = null;
  const daCo = cache.get(khoaDash);
  if (daCo) { try { thongKe = JSON.parse(daCo); } catch (e) { thongKe = null; } }

  if (!thongKe) {
    // Đếm trực tiếp trên lưới thay vì dựng object cho từng dòng:
    // bảng điểm vài chục nghìn dòng trước đây làm trang quản trị tải rất lâu.
    const khois = {}, lops = {}, lopMon = {};
    const shDt = ss.getSheetByName(TAB.DIEM_TONG);
    if (shDt && shDt.getLastRow() > 1) {
      const lc = Math.max(shDt.getLastColumn(), 1);
      const head = shDt.getRange(1, 1, 1, lc).getDisplayValues()[0].map(tenCotChuan);
      let iKhoi = head.indexOf('Khoi'), iLop = head.indexOf('Lop'), iMon = head.indexOf('Mon');
      if (iKhoi < 0) iKhoi = 0;
      if (iLop < 0) iLop = 1;
      if (iMon < 0) iMon = 2;
      // Chỉ đọc vùng chứa 3 cột Khoi/Lop/Mon thay vì toàn bộ bảng điểm
      // (bảng vài chục nghìn dòng × 11 cột là nguyên nhân trang quản trị tải chậm).
      const iMin = Math.min(iKhoi, iLop, iMon);
      const iMax = Math.max(iKhoi, iLop, iMon);
      const soCot = iMax - iMin + 1;
      const vals = shDt.getRange(2, iMin + 1, shDt.getLastRow() - 1, soCot).getDisplayValues();
      for (let i = 0; i < vals.length; i++) {
        const r = vals[i];
        const lop = String(r[iLop - iMin] || '').trim();
        const mon = String(r[iMon - iMin] || '').trim();
        if (!lop || !mon) continue;
        khois[String(r[iKhoi - iMin] || '').trim()] = 1;
        lops[lop] = 1;
        lopMon[lop + '|' + mon] = 1;
      }
    }
    const shHoso = ss.getSheetByName(TAB.HOSO);
    thongKe = {
      soKhoi: Object.keys(khois).length,
      soLop: Object.keys(lops).length,
      soMon: Object.keys(lopMon).length,
      soHocSinh: shHoso ? Math.max(shHoso.getLastRow() - 1, 0) : 0,
    };
    try { cache.put(khoaDash, JSON.stringify(thongKe), 120); } catch (e) {}
  }

  return {
    ok: true,
    danhMuc: dm,
    meta: {
      TEN_TRUONG: sachVanBan(meta.TEN_TRUONG, CAU_HINH_MAC_DINH.TEN_TRUONG),
      PHU_DE: sachVanBan(meta.PHU_DE, CAU_HINH_MAC_DINH.PHU_DE),
      HOC_KY: sachVanBan(meta.HOC_KY, CAU_HINH_MAC_DINH.HOC_KY),
      HOC_KY_LOC: meta.HOC_KY_LOC || CAU_HINH_MAC_DINH.HOC_KY_LOC,
      NAM_HOC: meta.NAM_HOC || CAU_HINH_MAC_DINH.NAM_HOC,
      GUI_EMAIL: meta.GUI_EMAIL || CAU_HINH_MAC_DINH.GUI_EMAIL,
      GHI_CHU: sachVanBan(meta.GHI_CHU, CAU_HINH_MAC_DINH.GHI_CHU),
      CAP_NHAT: meta.CAP_NHAT || '',
    },
    sheetUrl: 'https://docs.google.com/spreadsheets/d/' + SHEET_ID + '/edit',
    gvcnText: (function () {
      const m = docGvcnChiTiet(ss);
      return Object.keys(m).sort(function (a, b) {
        return String(a).localeCompare(String(b), 'vi', { numeric: true });
      }).map(function (l) {
        const g = m[l] || {};
        const cot = [l, g.ten || '', g.email || '', g.phone || ''];
        // Giữ đủ 4 cột để email/SĐT không bị lệch khi tải lại trang
        return g.email || g.phone ? cot.join(' | ') : (l + ' - ' + (g.ten || ''));
      }).join('\n');
    })(),
    thongKe: thongKe,
  };
}

/**
 * Nạp hàng loạt điểm từ file xuất ra (SMIS/Excel/CSV đã đọc ở trình duyệt).
 * d = { khoi, lop, mon, giaoVien, hocKy, cheDo:'thay'|'them',
 *       rows: [{ ma, hoTen, ngaySinh, lop?, mon?, diem: [{loaiDiem, diemSo}] }] }
 * - Bố cục RỘNG: khai báo lop/mon chung ở d; các cột điểm đã chuyển thành mảng diem.
 * - Bố cục DÀI: mỗi dòng 1 điểm; lop/mon có thể nằm riêng ở từng dòng (it.lop/it.mon).
 * Ghi trực tiếp vào DIEM_TONG (cheDo='thay' → thay toàn bộ các khối Lớp–Môn–Học kỳ liên quan),
 * tự bổ sung HOSO, lưu thời điểm cập nhật.
 */
function khoiTuLop(lop) {
  const m = String(lop || '').match(/\d+/);
  return m ? String(parseInt(m[0], 10)) : '';
}

function napDiemTuFile(d) {
  if (!d || !d.rows || !d.rows.length) return { error: 'Không có dòng dữ liệu nào để nạp.' };

  const ss = moSheet();
  const meta = docMeta(ss);
  const namHoc = chuanHoaNamHoc(d.namHoc || meta.NAM_HOC || CAU_HINH_MAC_DINH.NAM_HOC);
  const capNhat = Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy HH:mm');
  const hangMoi = [];
  const nhomThayThe = {}; // "lop|mon|hocKy" → 1
  d.rows.forEach(function (it) {
    const ma = normId(it.ma || '');
    if (!ma) return;
    const lop = String(it.lop || d.lop || '').trim();
    const mon = chuanHoaMon(String(it.mon || d.mon || ''));
    if (!lop || !mon) return;
    const hocKy = chuanHoaHocKy(it.hocKy || d.hocKy || 'HK1') || 'HK1';
    nhomThayThe[lop + '|' + mon + '|' + hocKy + '|' + namHoc] = 1;
    (it.diem || []).forEach(function (x) {
      const diem = String(x.diemSo === undefined ? '' : x.diemSo).trim();
      if (diem === '') return;
      hangMoi.push([String(it.khoi || d.khoi || khoiTuLop(lop)), lop, mon, String(it.giaoVien || d.giaoVien || ''), hocKy, namHoc, ma,
                    String(it.hoTen || '').trim(), suaLoiFont(String(x.loaiDiem || 'Điểm')) || 'Điểm', diem, capNhat]);
    });
  });
  if (!hangMoi.length) return { error: 'Không đọc được dòng điểm nào hợp lệ (thiếu Mã định danh / Lớp / Môn / giá trị điểm).' };

  // Tự tạo tab kho điểm nếu chưa tồn tại (chống lỗi khi chưa chạy caiDatHeThong)
  const shDt = taoTabVoiHeader(ss, TAB.DIEM_TONG, ['Khoi', 'Lop', 'Mon', 'GiaoVien', 'HocKy', 'NamHoc', 'MaDinhDanh', 'HoTen', 'LoaiDiem', 'DiemSo', 'CapNhat']);
  damBaoCotNamHoc(ss);
  let vals = shDt.getLastRow() > 1 ? shDt.getRange(2, 1, shDt.getLastRow() - 1, 11).getValues() : [];
  if ((d.cheDo || 'thay') === 'thay') {
    const thay = nhomThayThe;
    vals = vals.filter(function (r) {
      // Dòng chưa ghi năm học được coi là của năm hiện hành
      const nhRow = chuanHoaNamHoc(String(r[5] || '').trim() || namHoc);
      const key = String(r[1]).trim() + '|' + String(r[2]).trim() + '|' + chuanHoaHocKy(r[4]) + '|' + nhRow;
      return !thay[key];
    });
  }
  vals = vals.concat(hangMoi).sort(soSanhHangDiem);
  shDt.clearContents();
  shDt.getRange(1, 1, 1, 11).setValues([['Khoi', 'Lop', 'Mon', 'GiaoVien', 'HocKy', 'NamHoc', 'MaDinhDanh', 'HoTen', 'LoaiDiem', 'DiemSo', 'CapNhat']]);
  if (vals.length) shDt.getRange(2, 1, vals.length, 11).setValues(vals);
  shDt.getRange(1, 1, 1, 11).setFontWeight('bold').setBackground('#dbeafe');
  shDt.setFrozenRows(1);

  // Bổ sung hồ sơ (lớp ghi theo dòng dữ liệu nếu có)
  const daGhi = {};
  const hosoMoi = [];
  d.rows.forEach(function (it) {
    const ma = normId(it.ma || '');
    if (!ma || daGhi[ma]) return;
    daGhi[ma] = 1;
    hosoMoi.push({ ma: ma, hoTen: suaLoiFont(it.hoTen || ''), ngaySinh: it.ngaySinh || '', diem: [], lop: it.lop || d.lop || '' });
  });
  upsertHosoDaCoLop(ss, hosoMoi);

  ghiMeta(ss, 'CAP_NHAT', capNhat);
  bumpTheHe();
  try { guiThongBaoDiemMoi(nhomThayThe, namHoc, String(d.hocKy || 'HK1'), ss); } catch (e) { console.error(e); }
  ghiNhatKy('Nạp điểm', 'Nạp ' + hangMoi.length + ' điểm (' + Object.keys(nhomThayThe).length + ' nhóm)', hangMoi.length);
  const soNhom = Object.keys(nhomThayThe).length;
  return { ok: true, msg: 'Đã nạp ' + hangMoi.length + ' điểm (' + soNhom + ' nhóm lớp–môn) vào hệ thống.', soHang: hangMoi.length };
}

/** Như upsertHoso nhưng dòng đã tự kèm lớp (bố cục dài có thể nhiều lớp trong 1 file) */
function upsertHosoDaCoLop(ss, items) {
  const sh = taoTabVoiHeader(ss, TAB.HOSO, ['MaDinhDanh', 'HoTen', 'NgaySinh', 'Lop', 'GVCN']);
  const vals = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues() : [];
  const chiSo = {};
  vals.forEach(function (r, i) { chiSo[normId(r[0])] = i; });
  items.forEach(function (it) {
    if (chiSo[it.ma] === undefined) {
      vals.push([it.ma, it.hoTen, it.ngaySinh, it.lop || '', '']);
    } else {
      const r = vals[chiSo[it.ma]];
      if (it.hoTen && !r[1]) r[1] = it.hoTen;
      if (it.ngaySinh && !r[2]) r[2] = it.ngaySinh;
      if (it.lop && !r[3]) r[3] = it.lop;
    }
  });
  vals.sort(function (a, b) {
    const l = String(a[3]).localeCompare(String(b[3]), 'vi', { numeric: true });
    if (l) return l;
    return String(a[1]).localeCompare(String(b[1]), 'vi');
  });
  sh.clearContents();
  sh.getRange(1, 1, 1, 5).setValues([['MaDinhDanh', 'HoTen', 'NgaySinh', 'Lop', 'GVCN']]);
  sh.getRange(2, 1, vals.length, 5).setValues(vals);
  sh.getRange(1, 1, 1, 5).setFontWeight('bold').setBackground('#dbeafe');
  sh.setFrozenRows(1);
}

function luuDanhMuc(row) {
  if (!row) return { error: 'Thiếu dữ liệu.' };
  const lop = suaLoiFont(String(row['Lop'] || '').trim());
  const mon = suaLoiFont(String(row['Mon'] || '').trim());
  if (!lop || !mon) return { error: 'Cần nhập đủ Lớp và Môn.' };

  const ss = moSheet();
  const dmRows = docDanhMuc(ss);
  let tabName = String(row['TabName'] || '').trim() || (lop + '-' + mon);

  // Dòng đang sửa (nếu có): lấy TabName cũ để đổi tên tab tương ứng
  const sttSua = String(row['STT'] || '');
  const dongCu = sttSua ? dmRows.filter(function (r) { return r['STT'] === sttSua; })[0] : null;
  const tabCu = dongCu ? dongCu['TabName'] : '';

  // Trùng tab khác (khác dòng đang sửa) → tự thêm hậu số
  const trung = dmRows.filter(function (r) { return r['TabName'] === tabName && r['STT'] !== sttSua; });
  if (trung.length) tabName = tabName + '-2';

  const moi = {
    'Khoi': String(row['Khoi'] || '').trim(),
    'Lop': lop,
    'Mon': mon,
    'GiaoVien': String(row['GiaoVien'] || '').trim(),
    'Email': String(row['Email'] || '').trim(),
    'TabName': tabName,
    'HocKy': String(row['HocKy'] || '').trim() || (docMeta(ss).HOC_KY_LOC || 'HK1'),
    'GhiChu': String(row['GhiChu'] || '').trim(),
  };

  // Tạo tab mới HOẶC đổi tên tab cũ cho khớp danh mục
  const sh = ss.getSheetByName(tabName);
  if (!sh) {
    if (tabCu && ss.getSheetByName(tabCu)) ss.getSheetByName(tabCu).setName(tabName);
    else taoTabGiaoVien(ss, moi);
  }

  // Ghi lại dòng danh mục (sửa nếu khớp STT, ngược lại thêm)
  ghiDongDanhMuc(ss, moi, row['STT']);
  ghiNhatKy('Danh mục', 'Lưu danh mục ' + lop + ' · ' + mon, '');
  return { ok: true, msg: 'Đã lưu "' + lop + ' · ' + mon + '" (tab: ' + tabName + ')', danhMuc: docDanhMuc(ss) };
}

function xoaDanhMuc(tabName, xoaTab) {
  const ss = moSheet();
  const shDm = ss.getSheetByName(TAB.DANH_MUC);
  const vals = shDm.getDataRange().getValues();
  const header = vals[0].map(function (c) { return String(c).trim(); });
  const colTab = header.indexOf('TabName');
  let xoaTai = -1;
  for (let i = 1; i < vals.length; i++) {
    if (String(vals[i][colTab]).trim() === String(tabName)) { xoaTai = i + 1; break; }
  }
  if (xoaTai === -1) return { error: 'Không tìm thấy dòng danh mục.' };
  shDm.deleteRow(xoaTai);
  keoLaiSTT(shDm);

  // Xóa khối điểm tương ứng trong DIEM_TONG
  xoaKhoiDiem(ss, String(tabName));

  if (xoaTab) {
    const sh = ss.getSheetByName(String(tabName));
    if (sh) ss.deleteSheet(sh);
  }
  ghiNhatKy('Danh mục', 'Xóa danh mục ' + tabName, '');
  return { ok: true, msg: 'Đã xóa "' + tabName + '" khỏi danh mục.', danhMuc: docDanhMuc(ss) };
}

function luuCauHinh(d) {
  const ss = moSheet();
  const choPhep = ['TEN_TRUONG', 'PHU_DE', 'HOC_KY', 'HOC_KY_LOC', 'NAM_HOC', 'GUI_EMAIL', 'GHI_CHU'];
  choPhep.forEach(function (k) {
    if (d && d[k] !== undefined) ghiMeta(ss, k, suaLoiFont(String(d[k]).trim()));
  });
  bumpTheHe();
  ghiNhatKy('Cấu hình', 'Cập nhật cấu hình trang công khai', '');
  return { ok: true, msg: 'Đã lưu cấu hình trang công khai.' };
}

/* ========================= 5) ĐỒNG BỘ TỰ ĐỘNG ========================= */

/** onEdit: chỉ ĐÁNH DẤU tab bị sửa (nhẹ, chạy ngay khi GV gõ) */
function onEdit(e) {
  try {
    const name = e.range.getSheet().getName();
    if (name === TAB.DANH_MUC || name === TAB.META || laTabGiaoVien(e.source, name)) {
      danhDauDirty(name);
    }
  } catch (err) { /* onEdit không được phép đổ lỗi */ }
}

/** Trigger mỗi 5 phút: gộp các tab vừa bị sửa vào DIEM_TONG */
function xuLyDongBo() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return; // có lần chạy khác đang gộp
  try {
    const dirty = layVaXoaDirty();
    if (!dirty.length) return;
    const ss = moSheet();
    dirty.forEach(function (name) { if (name !== TAB.DANH_MUC && name !== TAB.META) dongBoBlock(ss, name); });
    bumpTheHe();
  } finally {
    lock.releaseLock();
  }
}

/** Gộp lại TOÀN BỘ (nút "Đồng bộ ngay" + trigger an toàn mỗi 6 giờ) */
function dongBoTatCa(ghiLog) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ss = moSheet();
    const dm = docDanhMuc(ss);
    let soTab = 0, loi = [];
    dm.forEach(function (r) {
      const kq = dongBoBlock(ss, r['TabName'], dm, r);
      if (kq && kq.error) loi.push(r['TabName'] + ': ' + kq.error); else soTab++;
    });
    layVaXoaDirty(); // mọi thay đổi đã được gộp
    bumpTheHe();
    if (ghiLog) ghiNhatKy('Đồng bộ', 'Đồng bộ tất cả tab: ' + soTab + ' tab', soTab);
    return { ok: true, msg: 'Đã đồng bộ ' + soTab + ' tab (khối/lớp/môn)' + (loi.length ? '. Lỗi: ' + loi.join('; ') : '.'), soTab: soTab };
  } finally {
    lock.releaseLock();
  }
}

/** Gộp MỘT tab GV vào DIEM_TONG (giữ thứ tự khối → lớp → môn) */
function dongBoBlock(ss, tabName, dmList, dmRow) {
  const dm = dmRow || (dmList || docDanhMuc(ss)).filter(function (r) { return r['TabName'] === String(tabName); })[0];
  if (!dm) return { error: 'Không có trong danh mục' };
  const sh = ss.getSheetByName(tabName);
  if (!sh) return { error: 'Tab không tồn tại (đã bị đổi tên?)' };

  // 1) Đọc tab GV dạng lưới sổ điểm
  const items = docTabGiaoVien(sh);
  const capNhat = Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy HH:mm');
  const monChuan = chuanHoaMon(dm['Mon']);
  const namHoc = String((docMeta(ss).NAM_HOC) || CAU_HINH_MAC_DINH.NAM_HOC).trim();
  const hangMoi = [];
  items.forEach(function (it) {
    it.diem.forEach(function (d) {
      hangMoi.push([String(dm['Khoi'] || khoiTuLop(dm['Lop'])), dm['Lop'], monChuan, dm['GiaoVien'], dm['HocKy'], namHoc,
                    it.ma, it.hoTen, d.loaiDiem, d.diemSo, capNhat]);
    });
  });

  // 2) Thay khối cũ của (Lop, Mon, HocKy, NamHoc) trong DIEM_TONG rồi sắp xếp lại toàn bộ
  damBaoCotNamHoc(ss);
  const shDt = taoTabVoiHeader(ss, TAB.DIEM_TONG, ['Khoi', 'Lop', 'Mon', 'GiaoVien', 'HocKy', 'NamHoc', 'MaDinhDanh', 'HoTen', 'LoaiDiem', 'DiemSo', 'CapNhat']);
  let vals = shDt.getLastRow() > 1 ? shDt.getRange(2, 1, shDt.getLastRow() - 1, 11).getValues() : [];
  vals = vals.filter(function (r) {
    const cungNam = !String(r[5] || '').trim() || String(r[5]).trim() === namHoc;
    return !(cungNam && String(r[1]).trim() === dm['Lop'] && chuanHoaMon(String(r[2])) === monChuan && String(r[4]).trim() === dm['HocKy']);
  });
  vals = vals.concat(hangMoi).sort(soSanhHangDiem);
  shDt.clearContents();
  shDt.getRange(1, 1, 1, 11).setValues([['Khoi', 'Lop', 'Mon', 'GiaoVien', 'HocKy', 'NamHoc', 'MaDinhDanh', 'HoTen', 'LoaiDiem', 'DiemSo', 'CapNhat']]);
  if (vals.length) shDt.getRange(2, 1, vals.length, 11).setValues(vals);
  shDt.getRange(1, 1, 1, 11).setFontWeight('bold').setBackground('#dbeafe');
  shDt.setFrozenRows(1);

  // 3) Bổ sung hồ sơ học sinh từ tab GV (họ tên, ngày sinh nếu có)
  upsertHoso(ss, items, dm['Lop']);

  // 4) Cập nhật trạng thái dòng danh mục + thời điểm đồng bộ
  capNhatTrangThaiDanhMuc(ss, tabName, items.length, capNhat);
  ghiMeta(ss, 'CAP_NHAT', capNhat);
  return { ok: true, soHang: hangMoi.length };
}

/** Thứ tự chuẩn các môn theo chương trình (dùng để sắp xếp) */
const DANH_SACH_MON = ['Toán', 'Ngữ văn', 'Ngoại ngữ 1', 'Ngoại ngữ 2', 'Ngoại ngữ 3',
  'Giáo dục công dân', 'Công nghệ', 'Tin học', 'Khoa học tự nhiên',
  'Lịch sử và Địa lý', 'Giáo dục thể chất', 'Nghệ thuật',
  'Hoạt động trải nghiệm', 'Giáo dục địa phương', 'Giáo dục kinh tế và pháp luật'];

/** Bỏ dấu tiếng Việt (để so khớp tên môn không phụ thuộc dấu/chữ hoa/cách viết liền) */
function boDau(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D');
}

/** Chuẩn hóa tên môn về tên hiển thị chuẩn: "Ngoạingữ1", "NGOẠI NGỮ 1", "NN1"... → "Ngoại ngữ 1" */
function chuanHoaMon(raw) {
  raw = suaLoiFont(String(raw == null ? '' : raw));
  const k = boDau(raw).toLowerCase().replace(/[^a-z0-9]/g, '');
  const bang = {
    'toan': 'Toán',
    'nguvan': 'Ngữ văn',
    'ngoaingu': 'Ngoại ngữ 1',
    'ngoaingu1': 'Ngoại ngữ 1',
    'tienganh': 'Ngoại ngữ 1',
    'tienganh1': 'Ngoại ngữ 1',
    'anhvan': 'Ngoại ngữ 1',
    'ngoaingu2': 'Ngoại ngữ 2',
    'ngoaingu3': 'Ngoại ngữ 3',
    'nn1': 'Ngoại ngữ 1',
    'nn2': 'Ngoại ngữ 2',
    'gdcd': 'Giáo dục công dân',
    'giaoduccongdan': 'Giáo dục công dân',
    'congnghe': 'Công nghệ',
    'tinhoc': 'Tin học',
    'khtn': 'Khoa học tự nhiên',
    'khoahoctunhien': 'Khoa học tự nhiên',
    'lichsuvadiali': 'Lịch sử và Địa lý',
    'lichsuvadialy': 'Lịch sử và Địa lý',
    'lichsudiali': 'Lịch sử và Địa lý',
    'lichsudialy': 'Lịch sử và Địa lý',
    'gdtc': 'Giáo dục thể chất',
    'giaoducthechat': 'Giáo dục thể chất',
    'giaoductheechat': 'Giáo dục thể chất',
    'nghethuat': 'Nghệ thuật',
    'amnhac': 'Nghệ thuật', 'mithuat': 'Nghệ thuật',
    'hdtn': 'Hoạt động trải nghiệm',
    'hoatdongtrainghiem': 'Hoạt động trải nghiệm',
    'hoatdongtrainghiemhuongnghiep': 'Hoạt động trải nghiệm',
    'gddp': 'Giáo dục địa phương',
    'giaoducdiaphuong': 'Giáo dục địa phương',
    'gdktpl': 'Giáo dục kinh tế và pháp luật',
    'giaoduckinhtephapluat': 'Giáo dục kinh tế và pháp luật',
    'giaoduckinhtevaphapluat': 'Giáo dục kinh tế và pháp luật',
  };
  if (bang[k]) return bang[k];
  // Dự phòng: tên còn sót ký tự lỗi font (lệch 1 ký tự) → lấy tên gần nhất
  const gan = timKhoaGan(k, bang);
  return gan || String(raw || '').trim();
}

function khoangCachLevenshtein(a, b) {
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > 1) return 99;
  let prev = [], cur = [];
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      const thay = prev[j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1);
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, thay);
    }
    const tmp = prev; prev = cur; cur = tmp;
  }
  return prev[n];
}

/** Tìm tên môn chuẩn gần nhất nếu chỉ lệch đúng 1 ký tự (chống lỗi font lẻ) */
function timKhoaGan(k, bang) {
  if (!k || k.length < 4) return '';
  let ten = '', dTot = 2;
  for (const key in bang) {
    if (Math.abs(key.length - k.length) > 1) continue;
    const d = khoangCachLevenshtein(k, key);
    if (d < dTot) { dTot = d; ten = bang[key]; }
  }
  return dTot <= 1 ? ten : '';
}

/** Vị trí sắp xếp của một môn (môn lạ xếp sau cùng, giữ tên gốc) */
function thuTuMon(ten) {
  const i = DANH_SACH_MON.indexOf(chuanHoaMon(ten));
  return i === -1 ? 100 : i;
}

/** So sánh để sắp xếp: KHỐI → LỚP → MÔN (theo thứ tự chương trình) → HỌC KỲ */
function soSanhHangDiem(a, b) {
  const ka = parseInt(a[0], 10) || 0, kb = parseInt(b[0], 10) || 0;
  if (ka !== kb) return ka - kb;
  const l = String(a[1]).localeCompare(String(b[1]), 'vi', { numeric: true });
  if (l) return l;
  const ma = thuTuMon(a[2]), mb = thuTuMon(b[2]);
  if (ma !== mb) return ma - mb;
  return String(a[4]).localeCompare(String(b[4]));
}

/** Đọc 1 tab GV: cột MaDinhDanh|HoTen(|NgaySinh)|các cột điểm (tên cột = loại điểm) */
function docTabGiaoVien(sh) {
  const vals = sh.getDataRange().getDisplayValues();
  if (vals.length < 2) return [];
  // Chuẩn hoá tiêu đề: "Mã định danh" / "MÃ£ Ä‘á»‹nh danh" / "MaDinhDanh" đều hiểu như nhau
  const headers = vals[0].map(function (c) { return tenCotChuan(c); });
  let colMa = headers.indexOf('MaDinhDanh');
  const colTen = headers.indexOf('HoTen');
  const colNs = headers.indexOf('NgaySinh');
  // Không nhận ra tiêu đề → dùng cột đầu tiên (đúng mẫu sổ điểm), tránh mất sạch dữ liệu
  if (colMa === -1) colMa = 0;
  // Các cột thông tin (không phải đầu điểm) — tránh sinh ra "loại điểm" rác
  const KHONG_PHAI_DIEM = {
    STT: 1, Khoi: 1, Lop: 1, Mon: 1, GiaoVien: 1, Email: 1, TabName: 1,
    HocKy: 1, SoHS: 1, NamHoc: 1, CapNhat: 1, CapNhatCuoi: 1, GhiChu: 1,
  };
  const items = [];
  for (let i = 1; i < vals.length; i++) {
    const ma = normId(vals[i][colMa]);
    if (!ma) continue;
    const diem = [];
    headers.forEach(function (h, c) {
      if (!h || c === colMa || c === colTen || c === colNs) return;
      if (KHONG_PHAI_DIEM[h]) return;
      const v = String(vals[i][c] || '').trim();
      if (v !== '') diem.push({ loaiDiem: h, diemSo: v });
    });
    items.push({
      ma: ma,
      hoTen: colTen >= 0 ? suaLoiFont(String(vals[i][colTen] || '').trim()) : '',
      ngaySinh: colNs >= 0 ? String(vals[i][colNs] || '').trim() : '',
      diem: diem,
    });
  }
  return items;
}

function upsertHoso(ss, items, lop) {
  const sh = taoTabVoiHeader(ss, TAB.HOSO, ['MaDinhDanh', 'HoTen', 'NgaySinh', 'Lop', 'GVCN']);
  const vals = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues() : [];
  const chiSo = {};
  vals.forEach(function (r, i) { chiSo[normId(r[0])] = i; });
  items.forEach(function (it) {
    if (it.ma === '') return;
    if (chiSo[it.ma] === undefined) {
      vals.push([it.ma, it.hoTen, it.ngaySinh, lop, '']);
    } else {
      const r = vals[chiSo[it.ma]];
      if (it.hoTen && !r[1]) r[1] = it.hoTen;
      if (it.ngaySinh && !r[2]) r[2] = it.ngaySinh;
      if (lop && !r[3]) r[3] = lop;
    }
  });
  vals.sort(function (a, b) {
    const l = String(a[3]).localeCompare(String(b[3]), 'vi', { numeric: true });
    if (l) return l;
    return String(a[1]).localeCompare(String(b[1]), 'vi');
  });
  sh.clearContents();
  sh.getRange(1, 1, 1, 5).setValues([['MaDinhDanh', 'HoTen', 'NgaySinh', 'Lop', 'GVCN']]);
  if (vals.length) sh.getRange(2, 1, vals.length, 5).setValues(vals);
  sh.getRange(1, 1, 1, 5).setFontWeight('bold').setBackground('#dbeafe');
  sh.setFrozenRows(1);
}

function xoaKhoiDiem(ss, tabName) {
  const dm = docDanhMuc(ss).filter(function (r) { return r['TabName'] === tabName; })[0];
  const shDt = ss.getSheetByName(TAB.DIEM_TONG);
  if (!dm || !shDt || shDt.getLastRow() < 2) return;
  let vals = shDt.getRange(2, 1, shDt.getLastRow() - 1, 11).getValues();
  vals = vals.filter(function (r) {
    return !(String(r[1]).trim() === dm['Lop'] && chuanHoaMon(String(r[2])) === chuanHoaMon(dm['Mon']) && String(r[4]).trim() === dm['HocKy']);
  });
  shDt.clearContents();
  shDt.getRange(1, 1, 1, 11).setValues([['Khoi', 'Lop', 'Mon', 'GiaoVien', 'HocKy', 'NamHoc', 'MaDinhDanh', 'HoTen', 'LoaiDiem', 'DiemSo', 'CapNhat']]);
  if (vals.length) shDt.getRange(2, 1, vals.length, 11).setValues(vals);
  shDt.getRange(1, 1, 1, 11).setFontWeight('bold').setBackground('#dbeafe');
  bumpTheHe();
}

/* ---- danh sách tab "bẩn" (danh dấu trong onEdit) ---- */

function danhDauDirty(name) {
  const cache = CacheService.getScriptCache();
  const danhSach = JSON.parse(cache.get('DIRTY_LIST') || '[]');
  if (danhSach.indexOf(name) === -1) {
    danhSach.push(name);
    cache.put('DIRTY_LIST', JSON.stringify(danhSach), 21600);
  }
}

function layVaXoaDirty() {
  const cache = CacheService.getScriptCache();
  const ds = JSON.parse(cache.get('DIRTY_LIST') || '[]');
  cache.remove('DIRTY_LIST');
  return ds;
}

function laTabGiaoVien(ss, name) {
  const cache = CacheService.getScriptCache();
  let ds = cache.get('TAB_LIST');
  if (!ds) {
    ds = JSON.stringify(docDanhMuc(ss).map(function (r) { return r['TabName']; }));
    cache.put('TAB_LIST', ds, 600);
  }
  return JSON.parse(ds).indexOf(name) !== -1;
}

/* ========================= 6) CÀI ĐẶT BAN ĐẦU ========================= */

/** CHẠY MỘT LẦN duy nhất khi bắt đầu: tạo tab mẫu, mật khẩu admin, trigger tự động */
function caiDatHeThong() {
  xoaCoCauTruc(); // buộc kiểm tra lại cấu trúc cột sau khi cài đặt
  const ss = moSheet();
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('ADMIN_PASSWORD')) props.setProperty('ADMIN_PASSWORD', MAT_KHAU_MAC_DINH);

  // Tab quản trị
  taoTabVoiHeader(ss, TAB.DANH_MUC, ['STT', 'Khoi', 'Lop', 'Mon', 'GiaoVien', 'Email', 'TabName', 'HocKy', 'SoHS', 'CapNhatCuoi', 'GhiChu']);
  taoTabVoiHeader(ss, TAB.DIEM_TONG, ['Khoi', 'Lop', 'Mon', 'GiaoVien', 'HocKy', 'NamHoc', 'MaDinhDanh', 'HoTen', 'LoaiDiem', 'DiemSo', 'CapNhat']);
  taoTabVoiHeader(ss, TAB.HOSO, ['MaDinhDanh', 'HoTen', 'NgaySinh', 'Lop', 'GVCN']);
  taoTabVoiHeader(ss, TAB.GVCN, ['Lop', 'GVCN', 'Email', 'DienThoai']);
  taoTabVoiHeader(ss, TAB.NHAT_KY, ['ThoiGian', 'HanhDong', 'ChiTiet', 'SoDong', 'Nguoi']);

  const meta = ss.getSheetByName(TAB.META) || ss.insertSheet(TAB.META);
  if (meta.getLastRow() === 0) {
    meta.getRange(1, 1, 8, 2).setValues([
      ['Khoa', 'GiaTri'],
      ['TEN_TRUONG', CAU_HINH_MAC_DINH.TEN_TRUONG],
      ['PHU_DE', CAU_HINH_MAC_DINH.PHU_DE],
      ['HOC_KY', CAU_HINH_MAC_DINH.HOC_KY],
      ['HOC_KY_LOC', CAU_HINH_MAC_DINH.HOC_KY_LOC],
      ['NAM_HOC', CAU_HINH_MAC_DINH.NAM_HOC],
      ['GUI_EMAIL', CAU_HINH_MAC_DINH.GUI_EMAIL],
      ['GHI_CHU', CAU_HINH_MAC_DINH.GHI_CHU],
    ]);
    meta.getRange('A1:B1').setFontWeight('bold');
  }

  // Dữ liệu mẫu: 1 lớp 8A1 với 2 môn — chạy thử toàn hệ thống
  if (docDanhMuc(ss).length === 0) {
    luuDanhMuc({ Khoi: '8', Lop: '8A1', Mon: 'Toán', GiaoVien: 'GV mẫu A', TabName: '8A1-Toán', HocKy: 'HK1' });
    luuDanhMuc({ Khoi: '8', Lop: '8A1', Mon: 'Ngữ văn', GiaoVien: 'GV mẫu B', TabName: '8A1-Ngữ văn', HocKy: 'HK1' });
    const t1 = ss.getSheetByName('8A1-Toán');
    t1.getRange(2, 1, 3, 7).setValues([
      ['012345678901', 'Nguyễn Văn An (mẫu)', '05/03/2012', '8.5', '9', '8', '9'],
      ['012345678902', 'Trịnh Thị Bình (mẫu)', '12/09/2012', '7', '7.5', '6', '8'],
      ['012345678903', 'Lê Văn Cường (mẫu)', '21/11/2012', '9', '8.5', '9', '10'],
    ]);
    const t2 = ss.getSheetByName('8A1-Ngữ văn');
    t2.getRange(2, 1, 3, 7).setValues([
      ['012345678901', 'Nguyễn Văn An (mẫu)', '05/03/2012', '7.5', '8', '7', '8.5'],
      ['012345678902', 'Trịnh Thị Bình (mẫu)', '12/09/2012', '8', '8', '8.5', '9'],
      ['012345678903', 'Lê Văn Cường (mẫu)', '21/11/2012', '6.5', '7', '6', '7.5'],
    ]);
  }

  // Kéo lại dòng STT cho DANH_MUC
  keoLaiSTT(ss.getSheetByName(TAB.DANH_MUC));

  // Trigger tự động: gộp mỗi 5 phút + gộp lại toàn cục mỗi 6 giờ
  caiTrigger();

  // Chạy gộp lần đầu + khóa các tab quản trị (chỉ admin sửa được)
  dongBoTatCa();
  khoaTabQuanTri(ss);

  Logger.log('Cài đặt xong! Mật khẩu admin mặc định: ' + MAT_KHAU_MAC_DINH + ' — hãy đổi trong trang admin.');
}

function caiTrigger() {
  const cu = ScriptApp.getProjectTriggers();
  cu.forEach(function (t) {
    if (t.getHandlerFunction() === 'xuLyDongBo' || t.getHandlerFunction() === 'dongBoTatCa') {
      ScriptApp.deleteTrigger(t);
    }
  });
  ScriptApp.newTrigger('xuLyDongBo').timeBased().everyMinutes(5).create();
  ScriptApp.newTrigger('dongBoTatCa').timeBased().everyHours(6).create();
}

/** Tạo tab GV mới với header sổ điểm + khóa tab: chỉ GV (theo email) + admin được sửa */
function taoTabGiaoVien(ss, dm) {
  const sh = ss.insertSheet(dm['TabName']);
  sh.getRange(1, 1, 1, 7).setValues([['MaDinhDanh', 'HoTen', 'NgaySinh', 'TX1', 'TX2', 'GK', 'CK']]);
  sh.getRange(1, 1, 1, 7).setFontWeight('bold').setBackground('#dcfce7');
  sh.setFrozenRows(1);
  sh.getRange('A:B').setHorizontalAlignment('left');

  const p = sh.protect().setDescription('Tab điểm của ' + (dm['GiaoVien'] || dm['TabName']));
  p.setWarningOnly(false);
  String(dm['Email'] || '').split(/[;,\s]+/).forEach(function (email) {
    email = email.trim();
    if (email) { try { p.addEditor(email); } catch (err) { /* email không hợp lệ: bỏ qua */ } }
  });
  return sh;
}

function khoaTabQuanTri(ss) {
  [TAB.DANH_MUC, TAB.DIEM_TONG, TAB.HOSO, TAB.META].forEach(function (ten) {
    const sh = ss.getSheetByName(ten);
    if (!sh) return;
    try {
      const p = sh.protect().setDescription('Chỉ admin được chỉnh tab ' + ten);
      p.setWarningOnly(false);
      // không thêm editor nào ngoài chủ sở hữu
    } catch (err) { /* đã bảo vệ từ trước */ }
  });
}


/* ------------------------------------------------------------------
   ĐỌC SHEET AN TOÀN
   Tên cột được chuẩn hoá trước khi dùng làm khoá: "Môn", "MÃ´n", "MON",
   "Điểm số"... đều quy về cùng một tên chuẩn. Nhờ vậy dữ liệu bị lỗi
   bảng mã ở dòng tiêu đề không còn làm mất toàn bộ bảng điểm.
   ------------------------------------------------------------------ */
const COT_CHUAN = {
  stt: 'STT', khoi: 'Khoi', lop: 'Lop', mon: 'Mon', giaovien: 'GiaoVien',
  email: 'Email', tabname: 'TabName', hocky: 'HocKy', sohs: 'SoHS',
  capnhatcuoi: 'CapNhatCuoi', ghichu: 'GhiChu', namhoc: 'NamHoc',
  madinhdanh: 'MaDinhDanh', hoten: 'HoTen', loaidiem: 'LoaiDiem',
  diemso: 'DiemSo', capnhat: 'CapNhat', ngaysinh: 'NgaySinh', gvcn: 'GVCN',
  dienthoai: 'DienThoai', sodienthoai: 'DienThoai', sdt: 'DienThoai',
  khoa: 'Khoa', giatri: 'GiaTri', thoigian: 'ThoiGian', hanhdong: 'HanhDong',
  chitiet: 'ChiTiet', sodong: 'SoDong', nguoi: 'Nguoi',
};
const TEN_COT_CHUAN = {};
Object.keys(COT_CHUAN).forEach(function (k) { TEN_COT_CHUAN[COT_CHUAN[k]] = 1; });

/** "Môn" / "MÃ´n" / "MON" / "Điểm số" → tên cột chuẩn; không nhận ra thì giữ nguyên */
function tenCotChuan(raw) {
  const s = suaLoiFont(String(raw == null ? '' : raw).replace(/^\uFEFF/, '').replace(/\u00A0/g, ' ').trim());
  const k = boDau(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  return COT_CHUAN[k] || s;
}

/** Lấy giá trị theo tên cột, tự lùi về đúng vị trí nếu tiêu đề không đọc được */
function layCot(r, ten, viTri) {
  const v = r[ten];
  if (v !== undefined && v !== '') return v;
  const p = r['__c' + viTri];
  return (p === undefined || p === null) ? (v || '') : p;
}

/** So khớp mã định danh, chấp nhận trường hợp Sheet lưu dạng số làm mất số 0 đầu */
function khopMa(a, b) {
  const x = normId(a), y = normId(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const kx = x.replace(/^0+/, ''), ky = y.replace(/^0+/, '');
  return !!kx && kx === ky;
}

function docSheet(ss, ten) {
  const sh = ss.getSheetByName(ten);
  if (!sh) return [];
  const giaTri = sh.getDataRange().getDisplayValues();
  if (giaTri.length < 2) return [];
  const dau = giaTri[0].map(function (c, i) { return tenCotChuan(c) || ('cot' + i); });

  // Chỉ những cột có tiêu đề "lạ" mới cần thêm khoá dự phòng theo vị trí
  const cotLa = [];
  dau.forEach(function (k, i) { if (!TEN_COT_CHUAN[k]) cotLa.push(i); });

  return giaTri.slice(1).map(function (row) {
    const obj = {};
    for (let i = 0; i < row.length; i++) {
      const v = suaLoiFont(row[i] === undefined ? '' : String(row[i]).trim());
      const k = dau[i] || ('cot' + i);
      if (obj[k] === undefined) obj[k] = v;   // tiêu đề trùng nhau: giữ cột đầu tiên
    }
    for (let j = 0; j < cotLa.length; j++) {
      const i = cotLa[j];
      obj['__c' + i] = suaLoiFont(row[i] === undefined ? '' : String(row[i]).trim());
    }
    // Số cột thật của bảng: dùng để nhận biết bảng cũ 10 cột (chưa có NamHoc)
    obj.__n = row.length;
    return obj;
  });
}

function docDanhMuc(ss) {
  const rows = docSheet(ss, TAB.DANH_MUC).filter(function (r) { return r['TabName']; });
  return rows.sort(function (a, b) {
    const ka = parseInt(a['Khoi'], 10) || 0, kb = parseInt(b['Khoi'], 10) || 0;
    if (ka !== kb) return ka - kb;
    const l = String(a['Lop']).localeCompare(String(b['Lop']), 'vi', { numeric: true });
    if (l) return l;
    return String(a['Mon']).localeCompare(String(b['Mon']), 'vi');
  });
}

function docMeta(ss) {
  const rows = docSheet(ss, TAB.META);
  const m = {};
  rows.forEach(function (r) { if (r['Khoa']) m[r['Khoa']] = r['GiaTri'] || ''; });
  return m;
}

function ghiMeta(ss, khoa, giaTri) {
  const sh = ss.getSheetByName(TAB.META) || ss.insertSheet(TAB.META);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, 2).setValues([['Khoa', 'GiaTri']]).setFontWeight('bold');
  }
  const khoaTab = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues() : [];
  for (let i = 0; i < khoaTab.length; i++) {
    if (String(khoaTab[i][0]).trim() === khoa) {
      sh.getRange(i + 2, 2).setValue(giaTri);
      return;
    }
  }
  sh.getRange(sh.getLastRow() + 1, 1, 1, 2).setValues([[khoa, giaTri]]);
}

function ghiDongDanhMuc(ss, moi, stt) {
  const sh = ss.getSheetByName(TAB.DANH_MUC) || (function () {
    const s = ss.insertSheet(TAB.DANH_MUC);
    s.getRange(1, 1, 1, 11).setValues([['STT', 'Khoi', 'Lop', 'Mon', 'GiaoVien', 'Email', 'TabName', 'HocKy', 'SoHS', 'CapNhatCuoi', 'GhiChu']]);
    return s;
  })();

  const dong = [moi['STT'] || '', moi['Khoi'], moi['Lop'], moi['Mon'], moi['GiaoVien'], moi['Email'], moi['TabName'], moi['HocKy'], moi['SoHS'] || '', moi['CapNhatCuoi'] || '', moi['GhiChu']];

  if (stt !== undefined && stt !== '') {
    sh.getRange(Number(stt) + 1, 2, 1, 10).setValues([dong.slice(1)]);
  } else {
    sh.appendRow([''].concat(dong.slice(1)));
    // kéo STT
    const n = sh.getLastRow();
    sh.getRange(n, 1).setValue(String(n - 1));
  }
}

/** Đánh lại số thứ tự cột STT của tab DANH_MUC sau khi thêm/xóa dòng */
function keoLaiSTT(shDm) {
  const n = shDm.getLastRow();
  if (n < 2) return;
  const stt = [];
  for (let i = 1; i <= n - 1; i++) stt.push([String(i)]);
  shDm.getRange(2, 1, stt.length, 1).setValues(stt);
}

function capNhatTrangThaiDanhMuc(ss, tabName, soHS, capNhat) {  const sh = ss.getSheetByName(TAB.DANH_MUC);
  const vals = sh.getDataRange().getValues();
  const header = vals[0].map(function (c) { return String(c).trim(); });
  const colTab = header.indexOf('TabName');
  for (let i = 1; i < vals.length; i++) {
    if (String(vals[i][colTab]).trim() === String(tabName)) {
      sh.getRange(i + 1, header.indexOf('SoHS') + 1).setValue(soHS ? String(soHS) : '');
      sh.getRange(i + 1, header.indexOf('CapNhatCuoi') + 1).setValue(capNhat);
      return;
    }
  }
}

function taoTabVoiHeader(ss, ten, header) {
  let sh = ss.getSheetByName(ten);
  if (!sh) sh = ss.insertSheet(ten);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, header.length).setValues([header]);
    sh.getRange(1, 1, 1, header.length).setFontWeight('bold').setBackground('#dbeafe');
    sh.setFrozenRows(1);
  }
  return sh;
}

/* ---- chống spam & bộ đệm thế hệ ---- */

function normId(s) { return String(s || '').replace(/\s+/g, '').toUpperCase(); }

/**
 * Chống spam tra cứu. Trả về chuỗi lỗi (rỗng = được phép tra).
 * - Mỗi mã định danh nghỉ TRANH_GIAY giây giữa 2 lượt.
 * - Hạn mức ngày đếm chung toàn trường, đặt cao để không chặn oan học sinh.
 */
function chongSpam(id) {
  const cache = CacheService.getScriptCache();
  if (cache.get('LAN:' + id)) return 'Bạn vừa tra cứu mã này. Vui lòng đợi vài giây rồi thử lại.';
  cache.put('LAN:' + id, '1', TRANH_GIAY);

  // Gói cả ngày + số lượt vào 1 property để chỉ tốn 1 lần đọc và 1 lần ghi
  const props = PropertiesService.getScriptProperties();
  const homNay = Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'yyyyMMdd');
  const goi = String(props.getProperty('DEM_LUOT') || '');
  const phan = goi.split(':');
  let so = (phan[0] === homNay) ? (Number(phan[1]) || 0) : 0;
  so++;
  props.setProperty('DEM_LUOT', homNay + ':' + so);
  if (so > GIOI_HAN_NGAY) return 'Hệ thống đã đạt giới hạn tra cứu trong ngày. Vui lòng thử lại sau 0 giờ.';
  return '';
}

/** Tăng "thế hệ" bộ đệm → mọi kết quả tra cứu cũ mất hiệu lực ngay */
function lamMoiCache() { bumpTheHe(); }
function bumpTheHe() {
  const props = PropertiesService.getScriptProperties();
  props.setProperty('CACHE_GEN', String((Number(props.getProperty('CACHE_GEN') || '0') + 1)));
}

/* ========================= HỖ TRỢ MỚI: NAM HOC, NGAY SINH, NHAT KY ========================= */

function chuanHoaNgay(s) {
  s = String(s || '').trim();
  if (!s) return '';
  // Bỏ phần giờ nếu ô ngày sinh bị định dạng ngày + giờ ("05/03/2012 00:00:00", "2012-03-05T00:00:00")
  s = s.split(/[T ]/)[0].trim();
  let m;
  if ((m = s.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})$/))) {
    return pad2(m[1]) + pad2(m[2]) + m[3];
  }
  if ((m = s.match(/^(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})$/))) {
    return pad2(m[3]) + pad2(m[2]) + m[1];
  }
  const digits = s.replace(/\D/g, '');
  if (digits.length === 6) return digits.slice(0, 4) + '20' + digits.slice(4); // dd/mm/yy → dd/mm/20yy
  if (digits.length === 8) return digits;
  return digits;
}

/** Chuẩn hóa nhãn học kỳ: "Học kỳ 1", "hoc ki I", "HK1", "1" → "HK1" */
function chuanHoaHocKy(v) {
  const tho = String(v == null ? '' : v).trim();
  if (!tho) return '';
  const k = boDau(tho).toLowerCase().replace(/\s+/g, '');
  if (/hk2|hocky2|hocki2|2$|ii$/.test(k)) return 'HK2';
  if (/hk1|hocky1|hocki1|1$|i$/.test(k)) return 'HK1';
  return tho;
}

/** Chuẩn hóa năm học: bỏ khoảng trắng, đổi gạch dài về gạch ngắn ("2026 – 2027" → "2026-2027") */
function chuanHoaNamHoc(v) {
  return String(v == null ? '' : v).replace(/\s+/g, '').replace(/[\u2013\u2014]/g, '-');
}
function pad2(x) { return String(x).padStart(2, '0'); }

function metaNamHoc(ss) {
  const m = docMeta(ss);
  return m.NAM_HOC || CAU_HINH_MAC_DINH.NAM_HOC;
}

/**
 * Bảo đảm tab DIEM_TONG luôn đủ cột theo đúng thứ tự:
 * Khoi | Lop | Mon | GiaoVien | HocKy | NamHoc | MaDinhDanh | HoTen | LoaiDiem | DiemSo | CapNhat
 * - Bảng cũ (10 cột, chưa có NamHoc): chèn thêm cột NamHoc vào vị trí 6.
 * - Không bao giờ ghi đè cột CapNhat hay dữ liệu đang có.
 */
function damBaoCotNamHoc(ss) {
  const sh = ss.getSheetByName(TAB.DIEM_TONG);
  if (!sh) return;
  if (sh.getLastRow() === 0) return; // tab còn trống, để lúc ghi dữ liệu tạo header

  let lc = Math.max(sh.getLastColumn(), 1);
  // Đọc tiêu đề qua tenCotChuan: tiêu đề bị lỗi bảng mã ("NÄƒm há»c") vẫn nhận đúng là NamHoc,
  // tránh việc chèn thêm cột NamHoc lặp lại và làm lệch toàn bộ dữ liệu.
  let header = sh.getRange(1, 1, 1, lc).getValues()[0].map(tenCotChuan);

  // 1) Bảng cũ (≤10 cột) chưa có cột NamHoc → chèn vào đúng vị trí 6.
  //    Bảng đã có ≥11 cột thì KHÔNG chèn (chỉ có thể là tiêu đề lạ), tránh làm lệch dữ liệu.
  let vuaChen = false;
  if (header.indexOf('NamHoc') === -1 && lc <= 10) {
    sh.insertColumnBefore(6);
    sh.getRange(1, 6).setValue('NamHoc');
    lc += 1;
    header = sh.getRange(1, 1, 1, lc).getValues()[0].map(tenCotChuan);
    vuaChen = true;
  }

  // 2) Điền năm học hiện hành cho dòng còn trống — CHỈ ngay sau khi vừa chèn cột.
  //    (Trước đây đọc toàn bộ cột NamHoc ở mọi request → rất chậm với bảng lớn.)
  if (vuaChen) {
    const cotNamHoc = header.indexOf('NamHoc') + 1;
    const lr = sh.getLastRow();
    if (cotNamHoc > 0 && lr >= 2) {
      const rng = sh.getRange(2, cotNamHoc, lr - 1, 1);
      const vals = rng.getValues();
      const def = metaNamHoc(ss);
      let changed = false;
      for (let i = 0; i < vals.length; i++) {
        if (!String(vals[i][0] || '').trim()) { vals[i][0] = def; changed = true; }
      }
      if (changed) rng.setValues(vals);
    }
  }

  // 3) Thiếu cột CapNhat ở cuối → bổ sung, không ghi đè cột đang có
  if (lc < 11) {
    sh.insertColumnsAfter(lc, 11 - lc);
    sh.getRange(1, 11).setValue('CapNhat');
  }
}

function damBaoCotGvcn(ss) {
  const sh = ss.getSheetByName(TAB.GVCN);
  if (!sh) return;
  if (sh.getLastRow() === 0) return;
  let lc = sh.getLastColumn();
  if (lc < 4) {
    sh.insertColumnsAfter(Math.max(lc, 1), 4 - lc);
    lc = 4;
  }
  const headers = ['Lop', 'GVCN', 'Email', 'DienThoai'];
  const hienTai = sh.getRange(1, 1, 1, 4).getValues()[0].map(function (c) { return String(c || '').trim(); });
  let canSua = false;
  for (let i = 0; i < 4; i++) if (hienTai[i] !== headers[i]) canSua = true;
  // Chỉ ghi khi thật sự sai (trước đây luôn tô đậm + tô màu ở mọi request)
  if (canSua) sh.getRange(1, 1, 1, 4).setValues([headers]).setFontWeight('bold').setBackground('#dbeafe');
}

function docGvcnChiTiet(ss) {
  const map = {};
  docSheet(ss, TAB.GVCN).forEach(function (r) {
    const lop = String(r['Lop'] || '').trim();
    if (lop) map[lop] = {
      ten: suaLoiFont(r['GVCN'] || ''),
      email: String(r['Email'] || '').trim(),
      phone: String(r['DienThoai'] || '').trim(),
    };
  });
  return map;
}

function ghiNhatKy(hanhDong, chiTiet, soDong) {
  const ss = moSheet();
  const sh = taoTabVoiHeader(ss, TAB.NHAT_KY, ['ThoiGian', 'HanhDong', 'ChiTiet', 'SoDong', 'Nguoi']);
  sh.appendRow([Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy HH:mm:ss'), hanhDong, chiTiet, soDong === undefined ? '' : soDong, 'admin']);
}

function layNhatKy() {
  const ss = moSheet();
  const sh = ss.getSheetByName(TAB.NHAT_KY);
  if (!sh || sh.getLastRow() < 2) return { ok: true, rows: [] };
  const vals = sh.getDataRange().getValues();
  const rows = vals.slice(1).map(function (r) {
    return { thoiGian: r[0], hanhDong: r[1], chiTiet: r[2], soDong: r[3] };
  }).reverse().slice(0, 50);
  return { ok: true, rows: rows };
}

/* ========================= SAO LUU / KHOI PHUC / XUAT ========================= */

function saoLuuDrive() {
  const ss = moSheet();
  const file = DriveApp.getFileById(ss.getId());
  const copy = file.makeCopy('BACKUP_' + Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'yyyyMMdd_HHmm') + '_' + ss.getName());
  ghiNhatKy('Sao lưu', 'Sao lưu lên Google Drive: ' + copy.getName(), '');
  return { ok: true, url: copy.getUrl(), name: copy.getName() };
}

function xuatBackupJson() {
  const ss = moSheet();
  const tabs = [TAB.DIEM_TONG, TAB.HOSO, TAB.DANH_MUC, TAB.GVCN, TAB.META, TAB.NHAT_KY];
  const out = {};
  tabs.forEach(function (t) {
    const sh = ss.getSheetByName(t);
    out[t] = sh ? sh.getDataRange().getValues() : [];
  });
  ghiNhatKy('Xuất dữ liệu', 'Xuất bản sao lưu JSON', '');
  return { ok: true, data: out, time: Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy HH:mm') };
}

function xuatCsv(tabName) {
  const allowed = [TAB.DIEM_TONG, TAB.HOSO, TAB.NHAT_KY, TAB.GVCN, TAB.DANH_MUC];
  if (allowed.indexOf(tabName) === -1) return { error: 'Tab không được phép xuất.' };
  const ss = moSheet();
  const sh = ss.getSheetByName(tabName);
  if (!sh) return { error: 'Tab không tồn tại.' };
  const vals = sh.getDataRange().getValues();
  const csv = vals.map(function (row) {
    return row.map(function (c) {
      const s = String(c === undefined || c === null ? '' : c);
      if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
      return s;
    }).join(',');
  }).join('\n');
  return { ok: true, filename: tabName + '.csv', csv: csv };
}

function khoiPhuc(backup) {
  const ss = moSheet();
  const data = (backup && backup.data) ? backup.data : backup;
  if (!data) return { error: 'Dữ liệu khôi phục không hợp lệ.' };
  let soDong = 0;
  if (data[TAB.DIEM_TONG]) { ghiLaiTab(ss, TAB.DIEM_TONG, data[TAB.DIEM_TONG]); soDong += Math.max(0, data[TAB.DIEM_TONG].length - 1); }
  if (data[TAB.HOSO]) { ghiLaiTab(ss, TAB.HOSO, data[TAB.HOSO]); }
  if (data[TAB.GVCN]) { ghiLaiTab(ss, TAB.GVCN, data[TAB.GVCN]); }
  damBaoCotNamHoc(ss);
  damBaoCotGvcn(ss);
  bumpTheHe();
  ghiMeta(ss, 'CAP_NHAT', Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy HH:mm') + ' (khôi phục từ bản sao lưu)');
  ghiNhatKy('Khôi phục', 'Khôi phục dữ liệu từ bản sao lưu', soDong);
  return { ok: true, msg: 'Đã khôi phục dữ liệu từ bản sao lưu.' };
}

function ghiLaiTab(ss, ten, values) {
  const sh = ss.getSheetByName(ten) || ss.insertSheet(ten);
  sh.clearContents();
  if (values && values.length && values[0].length) {
    sh.getRange(1, 1, values.length, values[0].length).setValues(values);
  }
}

/* ========================= THONG BAO EMAIL ========================= */

function guiThongBaoDiemMoi(nhomThayThe, namHoc, hocKy, ss) {
  const meta = docMeta(ss);
  if (String(meta.GUI_EMAIL || '').toLowerCase() !== 'true') return;
  const danhMuc = docDanhMuc(ss);
  const gvcnCt = docGvcnChiTiet(ss);
  const theoEmail = {};
  Object.keys(nhomThayThe).forEach(function (key) {
    const parts = key.split('|');
    const lop = parts[0], mon = parts[1];
    const dm = danhMuc.filter(function (r) { return r['Lop'] === lop && chuanHoaMon(r['Mon']) === chuanHoaMon(mon); })[0];
    let email = dm ? dm['Email'] : '';
    if (!email && gvcnCt[lop]) email = gvcnCt[lop].email;
    if (!email) return;
    if (!theoEmail[email]) theoEmail[email] = { lop: lop, mons: [] };
    theoEmail[email].mons.push(mon);
  });
  const emails = Object.keys(theoEmail);
  if (!emails.length) return;
  const tenTruong = meta.TEN_TRUONG || CAU_HINH_MAC_DINH.TEN_TRUONG;
  const subject = '[' + tenTruong + '] Đã cập nhật điểm ' + (hocKy || '') + ' ' + (namHoc || '');
  const body = 'Hệ thống tra cứu điểm vừa được cập nhật.\n\n' +
    emails.map(function (e) {
      return '- ' + theoEmail[e].lop + ': ' + theoEmail[e].mons.join(', ');
    }).join('\n') +
    '\n\nVui lòng kiểm tra và thông báo cho học sinh.\n' +
    'Trang tra cứu: xem cấu hình hệ thống.';
  try {
    if (emails.length === 1) MailApp.sendEmail(emails[0], subject, body);
    else MailApp.sendEmail(emails[0], subject, body, { bcc: emails.slice(1).join(',') });
  } catch (e) { console.error('Gui email that bai: ' + e); }
}

/* ========================= XAC MINH GVCN ========================= */

function xacMinhGvcn(text) {
  const nhap = {};
  String(text || '').split(/\r?\n/).forEach(function (line) {
    const d = tachDongGvcn(line);
    if (d) nhap[d.lop] = d.gv;
  });
  const ss = moSheet();
  const hienTai = docGvcnChiTiet(ss);
  const khac = [], thieu = [], duThua = [];
  Object.keys(hienTai).forEach(function (lop) {
    if (!nhap[lop]) { thieu.push(lop); return; }
    if (chuanHoaTen(nhap[lop]) !== chuanHoaTen(hienTai[lop].ten)) khac.push({ lop: lop, cu: hienTai[lop].ten, moi: nhap[lop] });
  });
  Object.keys(nhap).forEach(function (lop) {
    if (!hienTai[lop]) duThua.push(lop);
  });
  return {
    ok: true,
    tongNhap: Object.keys(nhap).length,
    tongHienTai: Object.keys(hienTai).length,
    khop: Object.keys(hienTai).length - khac.length - thieu.length,
    khac: khac,
    thieu: thieu,
    duThua: duThua
  };
}
function chuanHoaTen(s) { return String(s || '').trim().toLowerCase().replace(/\s+/g, ' '); }

/* ========================= MO SHEET + DAM BAO COT ========================= */

/* Kiểm tra/nâng cấp cấu trúc cột chỉ chạy tối đa 1 lần / 30 phút.
   Trước đây việc này chạy ở MỌI request → mỗi thao tác admin phải chờ
   thêm vài giây ghi/đọc Sheet, đó là nguyên nhân trang quản trị bị chậm. */
const SCHEMA_CO_KEY = 'SCHEMA_OK_V4';
const SCHEMA_CO_GIAY = 1800;

function xoaCoCauTruc() {
  try { CacheService.getScriptCache().remove(SCHEMA_CO_KEY); } catch (e) {}
}

function moSheet() {
  if (!SHEET_ID || SHEET_ID.indexOf('DAN_SHEET_ID') === 0) {
    throw new Error('Chưa cấu hình SHEET_ID trong Code.gs');
  }
  const ss = SpreadsheetApp.openById(SHEET_ID);
  try {
    const cache = CacheService.getScriptCache();
    if (!cache.get(SCHEMA_CO_KEY)) {
      damBaoCotNamHoc(ss);
      damBaoCotGvcn(ss);
      cache.put(SCHEMA_CO_KEY, '1', SCHEMA_CO_GIAY);
    }
  } catch (e) {
    console.error('Kiểm tra cấu trúc cột: ' + e);
  }
  return ss;
}

/* ========================= TRẢ KẾT QUẢ ========================= */

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** Dùng nội bộ khi doPost nhận data dạng chuỗi JSON */
function anJson(s) {
  try { return typeof s === 'string' ? JSON.parse(s || '{}') : (s || {}); }
  catch (e) { return {}; }
}

/* ========================= CÔNG CỤ CHẨN ĐOÁN / SỬA LỖI FONT ========================= */

/**
 * CHẠY TAY MỘT LẦN khi thấy dữ liệu trong Sheet bị "sai font" (mojibake).
 * Quét các cột chữ của mọi tab, chữa lại rồi ghi đè giá trị đã sửa.
 * Sau khi chạy, mở Sheet sẽ thấy cột Môn / Họ tên hiển thị đúng tiếng Việt.
 */
function suaLoiFontToanBo() {
  const ss = moSheet();
  const KHO = [
    [TAB.DANH_MUC,  ['Khoi', 'Lop', 'Mon', 'GiaoVien', 'TabName', 'GhiChu']],
    [TAB.DIEM_TONG, ['Mon', 'GiaoVien', 'HoTen', 'LoaiDiem']],
    [TAB.HOSO,      ['HoTen', 'Lop', 'GVCN']],
    [TAB.GVCN,      ['GVCN']],
    [TAB.META,      ['GiaTri']],
  ];
  let tongSua = 0;
  const chiTiet = [];

  KHO.forEach(function (cap) {
    const sh = ss.getSheetByName(cap[0]);
    if (!sh || sh.getLastRow() < 2) { chiTiet.push(cap[0] + ': bỏ qua'); return; }
    const lc = Math.max(sh.getLastColumn(), 1);
    const head = sh.getRange(1, 1, 1, lc).getDisplayValues()[0].map(tenCotChuan);
    const cotSua = [];
    cap[1].forEach(function (ten) {
      const i = head.indexOf(ten);
      if (i >= 0) cotSua.push(i);
    });
    if (!cotSua.length) { chiTiet.push(cap[0] + ': không thấy cột cần sửa'); return; }

    const rng = sh.getRange(2, 1, sh.getLastRow() - 1, lc);
    const vals = rng.getValues();
    let sua = 0;
    for (let i = 0; i < vals.length; i++) {
      for (let j = 0; j < cotSua.length; j++) {
        const c = cotSua[j];
        const cu = vals[i][c];
        if (typeof cu !== 'string' || !cu) continue;
        const moi = suaLoiFont(cu);
        if (moi !== cu) { vals[i][c] = moi; sua++; }
      }
    }
    if (sua) { rng.setValues(vals); tongSua += sua; }
    chiTiet.push(cap[0] + ': ' + sua + ' ô');
  });

  bumpTheHe();
  const msg = 'Đã chữa ' + tongSua + ' ô lỗi bảng mã — ' + chiTiet.join(' • ');
  try { ghiNhatKy('Sửa font', msg, tongSua); } catch (e) {}
  console.log(msg);
  return msg;
}

/**
 * CHẠY TAY khi cần kiểm tra hệ thống: ghi báo cáo vào tab CHAN_DOAN
 * (tiêu đề các tab, số dòng, 10 giá trị cột Môn đầu tiên và cách hệ thống hiểu).
 */
function chanDoanHeThong() {
  const ss = moSheet();
  const dong = [];
  const them = function (s) { dong.push([s]); };

  them('CHẨN ĐOÁN HỆ THỐNG — ' + Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy HH:mm'));
  them('');

  [TAB.DANH_MUC, TAB.DIEM_TONG, TAB.HOSO, TAB.GVCN, TAB.META].forEach(function (ten) {
    const sh = ss.getSheetByName(ten);
    if (!sh) { them('X ' + ten + ': KHÔNG CÓ TAB'); them(''); return; }
    const lc = Math.max(sh.getLastColumn(), 1);
    const head = sh.getRange(1, 1, 1, lc).getDisplayValues()[0];
    them('* ' + ten + ' — ' + Math.max(sh.getLastRow() - 1, 0) + ' dòng');
    them('   Tiêu đề gốc  : ' + head.join(' | '));
    them('   Hệ thống hiểu: ' + head.map(tenCotChuan).join(' | '));
    them('');
  });

  const meta = docMeta(ss);
  them('* META: NAM_HOC=' + (meta.NAM_HOC || '(trống)') +
       ' • HOC_KY_LOC=' + (meta.HOC_KY_LOC || '(trống)') +
       ' • CAP_NHAT=' + (meta.CAP_NHAT || '(trống)'));
  them('');

  const shDt = ss.getSheetByName(TAB.DIEM_TONG);
  if (shDt && shDt.getLastRow() > 1) {
    const lc = Math.max(shDt.getLastColumn(), 1);
    const head = shDt.getRange(1, 1, 1, lc).getDisplayValues()[0].map(tenCotChuan);
    let iMon = head.indexOf('Mon');
    if (iMon < 0) iMon = 2;
    const soDong = Math.min(10, shDt.getLastRow() - 1);
    const mau = shDt.getRange(2, iMon + 1, soDong, 1).getDisplayValues();
    them('* ' + soDong + ' giá trị cột Môn đầu tiên (gốc → sau khi chữa → tên chuẩn):');
    mau.forEach(function (r) {
      const goc = String(r[0] || '');
      const sua = suaLoiFont(goc);
      them('   "' + goc + '"  ->  "' + sua + '"  ->  "' + chuanHoaMon(sua) + '"');
    });
  }

  const sh = ss.getSheetByName('CHAN_DOAN') || ss.insertSheet('CHAN_DOAN');
  sh.clearContents();
  sh.getRange(1, 1, dong.length, 1).setValues(dong);
  sh.setColumnWidth(1, 600);
  console.log(dong.map(function (r) { return r[0]; }).join('\n'));
  return 'Đã ghi báo cáo vào tab CHAN_DOAN (mở Google Sheet để xem).';
}

/**
 * CHẠY TAY để thử tra cứu đúng một học sinh, xem hệ thống trả về gì.
 * Ví dụ: thuTraCuu('012345678901', '05/03/2012')
 */
function thuTraCuu(ma, ngaySinh) {
  const kq = traCuu(ma, ngaySinh);
  console.log(JSON.stringify(kq, null, 2));
  return kq;
}
