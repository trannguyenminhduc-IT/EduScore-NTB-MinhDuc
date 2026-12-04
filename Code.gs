/**
 * ============================================================================
 *  BACKEND TRA CỨU ĐIỂM — TRƯỜNG THCS NGUYỄN THÁI BÌNH
 * ============================================================================
 *  MÔ HÌNH: mỗi giáo viên một tab "Lớp-Môn" trong CÙNG một Google Sheet.
 *
 *      [Tab 8A1-Toán]  [Tab 8A1-Ngữ văn]  [Tab 8A2-Toán] ...
 *                 └──────────────┼──────────────┘
 *                        onEdit đánh dấu "có thay đổi"
 *                                 ▼
 *              Đồng bộ tự động (mỗi 5 phút) hoặc "Đồng bộ ngay"
 *                                 ▼
 *        [Tab DIEM_TONG] — lưu theo thứ tự KHỐI → LỚP → MÔN
 *                                 ▼
 *                  index.html tra cứu theo mã định danh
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
 *       điền vào SCRIPT_URL của cau-hinh.js.
 *    4. Chia sẻ Sheet cho giáo viên với quyền "Trình chỉnh sửa";
 *       mỗi GV chỉ sửa được tab của mình (đã khóa bằng Protection).
 * ============================================================================
 */

/* ========================= CẤU HÌNH ========================= */

// ID Google Sheet trung tâm (từ URL: docs.google.com/spreadsheets/d/<ID>/edit)
const SHEET_ID = '1Bg7Iw9NidXyT_0407Vs_fs5UoGnsmAvXX7KXf-mcrvA';

const TAB = {
  DANH_MUC:  'DANH_MUC',
  DIEM_TONG: 'DIEM_TONG',
  HOSO:      'HOSO',
  META:      'META',
  GVCN:      'GVCN',       // Lop|GVCN|Email|DienThoai
  NHAT_KY:   'NHAT_KY',
  THONG_KE:  'THONG_KE',   // Báo cáo truy cập theo tháng (cho Ban giám hiệu)
};

/* Tiêu đề cột dùng chung — trước đây mảng này bị chép lại ở 6 chỗ */
const HEADER_DIEM     = ['Khoi', 'Lop', 'Mon', 'GiaoVien', 'HocKy', 'NamHoc', 'MaDinhDanh', 'HoTen', 'LoaiDiem', 'DiemSo', 'CapNhat'];
const HEADER_DANH_MUC = ['STT', 'Khoi', 'Lop', 'Mon', 'GiaoVien', 'Email', 'TabName', 'HocKy', 'SoHS', 'CapNhatCuoi', 'GhiChu'];
const HEADER_HOSO     = ['MaDinhDanh', 'HoTen', 'NgaySinh', 'Lop', 'GVCN'];
const HEADER_GVCN     = ['Lop', 'GVCN', 'Email', 'DienThoai'];

/* Nhật ký: ghi cả tên + lớp học sinh để tra cứu lại khi cần */
const HEADER_NHAT_KY  = ['ThoiGian', 'HanhDong', 'MaDinhDanh', 'HoTen', 'Lop', 'ChiTiet', 'Nguoi'];
/* Báo cáo tháng: mỗi tháng 1 dòng */
const HEADER_THONG_KE = ['Thang', 'LuotTraCuu', 'SoHocSinh', 'LuotDangNhap', 'CapNhat'];

const CAU_HINH_MAC_DINH = {
  TEN_TRUONG:  'Trường THCS Nguyễn Thái Bình',
  PHU_DE:      'Cổng tra cứu kết quả học tập',
  HOC_KY:      'Học kỳ 1 — Năm học 2026-2027',
  HOC_KY_LOC:  'HK1',
  NAM_HOC:     '2026-2027',
  GUI_EMAIL:   'false',
  GHI_CHU:     'Mã định danh gồm các chữ số do giáo viên chủ nhiệm cung cấp',
};

const CACHE_GIAY    = 600;      // bộ đệm kết quả tra cứu: 10 phút
const TOKEN_GIAY    = 6 * 3600; // phiên đăng nhập admin: 6 giờ
const TRANH_GIAY    = 5;        // mỗi mã định danh nghỉ 5 giây giữa 2 lượt tra
const GIOI_HAN_NGAY = 50000;    // hạn mức an toàn cho cả trường

const MAT_KHAU_MAC_DINH = 'ntb2027';

/**
 * Mật khẩu mặc định ở trên là CỬA DỰ PHÒNG: luôn đăng nhập được cho tới khi
 * bạn đổi mật khẩu lần đầu trong trang quản trị. Khi đó hệ thống tự đặt cờ
 * DA_DOI_MAT_KHAU = 1 và mật khẩu mặc định hết hiệu lực.
 * Quên mật khẩu: chạy hàm datLaiMatKhau() trong Apps Script (không cần deploy lại).
 */

/** Phiên bản code — dùng để kiểm tra đã triển khai đúng bản chưa: ?action=version */
const PHIEN_BAN = '2026-12-04.1';

/* ========================= ROUTER CHÍNH ========================= */

/**
 * Gộp tham số từ query string VÀ từ body (form-urlencoded hoặc JSON).
 *
 * Vì sao cần: khi gọi bằng fetch(POST), có lần triển khai Apps Script không
 * đưa body vào e.parameter → p.action rỗng → rơi vào nhánh mặc định và trả
 * về "Không rõ yêu cầu." dù mật khẩu đúng. Đọc thẳng e.postData.contents
 * để không còn phụ thuộc hành vi đó.
 */
function thamSo(e) {
  const p = {};
  const q = (e && e.parameter) || {};
  for (const k in q) p[k] = q[k];

  const body = e && e.postData && e.postData.contents;
  if (!body) return p;

  const type = String((e.postData && e.postData.type) || '');
  if (type.indexOf('json') >= 0) {
    try {
      const o = JSON.parse(body) || {};
      for (const k in o) if (p[k] === undefined) p[k] = String(o[k]);
    } catch (err) { /* body không phải JSON hợp lệ: bỏ qua */ }
    return p;
  }

  body.split('&').forEach(function (cap) {
    if (!cap) return;
    const i = cap.indexOf('=');
    let k = i < 0 ? cap : cap.slice(0, i);
    let v = i < 0 ? '' : cap.slice(i + 1);
    try {
      k = decodeURIComponent(k.replace(/\+/g, ' '));
      v = decodeURIComponent(v.replace(/\+/g, ' '));
    } catch (err) { /* chuỗi mã hoá sai: giữ nguyên */ }
    if (k && p[k] === undefined) p[k] = v;
  });
  return p;
}

function doGet(e) {
  const p = thamSo(e);
  try {
    if (p.action === 'version')   return json({ ok: true, phienBan: PHIEN_BAN });
    if (p.action === 'config')    return json(layCauHinhCongKhai());
    if (p.action === 'login')     return json(dangNhapAdmin(p.pw || ''));
    if (p.action === 'dashboard') return json(canBo(p.token, layDashboard));
    if (p.id)                     return json(traCuu(p.id, p.dob || ''));
    return json({ error: 'Thiếu tham số truy vấn.', code: 'NO_ACTION' });
  } catch (err) {
    console.error(err);
    return json({ error: 'Hệ thống đang bận, vui lòng thử lại sau ít phút.', code: 'ERROR' });
  }
}

function doPost(e) {
  const p = thamSo(e);
  try {
    switch (p.action) {
      case 'login':          return json(dangNhapAdmin(p.pw || ''));
      case 'registrySave':   return json(canBo(p.token, function () { return luuDanhMuc(anJson(p.data)); }));
      case 'registryDelete': return json(canBo(p.token, function () { return xoaDanhMuc(p.tabName, p.xoaTab === '1'); }));
      case 'configSave':     return json(canBo(p.token, function () { return luuCauHinh(anJson(p.data)); }));
      case 'syncNow':        return json(canBo(p.token, function () { return dongBoTatCa(true); }));
      case 'fixFont':        return json(canBo(p.token, function () { return { ok: true, msg: suaLoiFontToanBo() }; }));
      case 'napDiem':        return json(canBo(p.token, function () { return napDiemTuFile(anJson(p.data)); }));
      case 'changePassword': return json(canBo(p.token, function () { return doiMatKhau(p.oldPw || '', p.newPw || ''); }));
      case 'gvcnSave':       return json(canBo(p.token, function () { return luuGvcn(p.text || ''); }));
      case 'xoaToanBoDiem':  return json(canBo(p.token, xoaToanBoDiem));
      case 'baoCaoRefresh':  return json(canBo(p.token, function () {
        const ds = capNhatBaoCaoThang(moSheet(), true);
        return { ok: true, baoCao: ds, msg: 'Đã cập nhật báo cáo: ' + ds.length + ' tháng.' };
      }));
      default: return json({ error: 'Không rõ yêu cầu.', code: 'UNKNOWN_ACTION' });
    }
  } catch (err) {
    console.error(err);
    return json({ error: 'Thao tác thất bại: ' + (err && err.message ? err.message : 'lỗi không xác định'), code: 'ERROR' });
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

  // Ghi nhật ký lượt tra cứu: có mã, tên và lớp để nhà trường đối chiếu khi cần
  ghiNhatKy('Tra cứu', 'Học sinh tra cứu điểm', {
    ma: id,
    hoTen: suaLoiFont(hosoRow['HoTen'] || ''),
    lop: String(hosoRow['Lop'] || '').trim(),
  });

  const meta = docMeta(ss);
  const namHocLoc = meta.NAM_HOC || CAU_HINH_MAC_DINH.NAM_HOC;
  const hocKyLoc = meta.HOC_KY_LOC || CAU_HINH_MAC_DINH.HOC_KY_LOC;

  const theHe = (PropertiesService.getScriptProperties().getProperty('CACHE_GEN') || '0');
  const cacheKey = 'G' + theHe + ':HS:' + id + ':' + namHocLoc + ':' + hocKyLoc;
  const cached = cache.get(cacheKey);
  if (cached) return JSON.parse(cached);

  const lopHs = String(hosoRow['Lop'] || '').trim();
  const khoiHs = khoiTuLop(lopHs);

  // Xếp hạng là thông tin phụ — lỗi ở đây không được làm hỏng việc tra cứu điểm
  let xepHang = null;
  try {
    if (lopHs) xepHang = layXepHang(ss, namHocLoc, hocKyLoc, id, lopHs, khoiHs);
  } catch (e) {
    console.error('Xếp hạng: ' + e);
  }

  const payload = {
    ok: true,
    namHoc: namHocLoc,
    capNhat: meta.CAP_NHAT ? ('Dữ liệu cập nhật: ' + meta.CAP_NHAT) : ('Học kỳ: ' + meta.HOC_KY),
    hocKy: meta.HOC_KY,
    data: {
      profile: chuyenHosoProfile(ss, hosoRow),
      subjects: docDiemTong(ss, id, hocKyLoc, namHocLoc),
      xepHang: xepHang,
    },
  };
  cache.put(cacheKey, JSON.stringify(payload), CACHE_GIAY);
  return payload;
}

function docDiemTong(ss, id, hocKyLoc, namHocLoc) {
  const sh = ss.getSheetByName(TAB.DIEM_TONG);
  if (!sh || sh.getLastRow() < 2) return {};
  const tieuDe = docTieuDe(sh);
  let iMa = tieuDe.dau.indexOf('MaDinhDanh');
  // Bảng cũ 10 cột đặt MaDinhDanh ở cột 6; bảng mới 11 cột ở cột 7.
  if (iMa < 0) iMa = tieuDe.soCot >= 11 ? 6 : 5;
  const cacDong = timDongTheoMa(sh, iMa, id);
  if (!cacDong.length) return {};

  const hkLoc = chuanHoaHocKy(hocKyLoc);
  const nhLoc = chuanHoaNamHoc(namHocLoc);
  const subjects = {};

  // Chỉ đọc các dòng của đúng học sinh này (thường nằm liền nhau) thay vì
  // tải toàn bộ bảng điểm vài chục nghìn dòng như trước — đây là điểm chậm nhất.
  let i = 0;
  while (i < cacDong.length) {
    let j = i;
    while (j + 1 < cacDong.length && cacDong[j + 1] === cacDong[j] + 1) j++;
    const batDau = cacDong[i];
    const soDong = cacDong[j] - batDau + 1;
    // getValues (giá trị thật) thay vì getDisplayValues (giá trị hiển thị):
    // nếu cột điểm lỡ bị định dạng ngày, giá trị hiển thị là "08/01/1900" nhưng
    // giá trị thật vẫn là 8.5 → trang tra cứu luôn hiện đúng điểm.
    const vals = sh.getRange(batDau, 1, soDong, tieuDe.soCot).getValues();
    for (let k = 0; k < vals.length; k++) {
      const r = taoDong(vals[k], tieuDe.dau, tieuDe.cotLa);
      const coNamHoc = Number(r.__n || 11) >= 11;
      const hk = chuanHoaHocKy(layCot(r, 'HocKy', 4));
      if (hkLoc && hk && hk !== hkLoc) continue;
      const nh = coNamHoc ? chuanHoaNamHoc(layCot(r, 'NamHoc', 5)) : '';
      if (nhLoc && nh && nh !== nhLoc) continue;
      const mon = chuanHoaMon(layCot(r, 'Mon', 2)) || 'Khác';
      // Đọc ô điểm từ giá trị thật + khôi phục nếu ô đó bị Sheets lưu thành ngày
      const iDiem = tieuDe.dau.indexOf('DiemSo') >= 0 ? tieuDe.dau.indexOf('DiemSo') : (coNamHoc ? 9 : 8);
      const diem = giaTriO(vals[k][iDiem], true) || layCot(r, 'DiemSo', coNamHoc ? 9 : 8) || '';
      const loai = layCot(r, 'LoaiDiem', coNamHoc ? 8 : 7) || '';
      if (diem === '' && !loai) continue;
      if (!subjects[mon]) subjects[mon] = [];
      subjects[mon].push({ loaiDiem: loai || 'Điểm', diemSo: diem });
    }
    i = j + 1;
  }

  // Trả về theo đúng thứ tự môn chương trình (kể cả với dữ liệu cũ đã lưu)
  const sapXep = Object.keys(subjects).sort(function (a, b) {
    return thuTuMon(a) - thuTuMon(b) || SAP_XEP_VI.compare(a, b);
  });
  const ketQua = {};
  sapXep.forEach(function (m) { ketQua[m] = subjects[m]; });
  return ketQua;
}

function timHocSinhRaw(ss, id) {
  const sh = ss.getSheetByName(TAB.HOSO);
  if (!sh || sh.getLastRow() < 2) return null;
  const tieuDe = docTieuDe(sh);
  let iMa = tieuDe.dau.indexOf('MaDinhDanh');
  if (iMa < 0) iMa = 0;
  const cacDong = timDongTheoMa(sh, iMa, id);
  if (!cacDong.length) return null;
  const row = sh.getRange(cacDong[0], 1, 1, tieuDe.soCot).getDisplayValues()[0];
  return taoDong(row, tieuDe.dau, tieuDe.cotLa);
}

function chuyenHosoProfile(ss, row) {
  if (!row) return null;
  const p = {};
  if (row['HoTen'])    p['HoTen'] = suaLoiFont(row['HoTen']);
  if (row['NgaySinh']) p['NgaySinh'] = row['NgaySinh'];
  if (row['Lop'])      p['Lop'] = row['Lop'];
  if (row['GVCN'])     p['GVCN'] = suaLoiFont(row['GVCN']);

  // Một lần đọc duy nhất tab GVCN (trước đây đọc 2 lần: chi tiết rồi danh sách tên)
  if (p['Lop']) {
    const ct = docGvcnChiTiet(ss)[p['Lop']];
    if (ct) {
      if (!p['GVCN'] && ct.ten) p['GVCN'] = ct.ten;
      if (ct.phone) p['SDT_GVCN'] = ct.phone;
      if (ct.email) p['Email_GVCN'] = ct.email;
    }
  }
  p['MaDinhDanh'] = row['MaDinhDanh'] || '';
  return p;
}

/* ========================= TBM TỔNG & XẾP HẠNG ========================= */

/* 4 môn đánh giá Đạt / Chưa đạt — KHÔNG tính vào TBM TỔNG */
const MON_DAT_CHUA_DAT = ['Giáo dục thể chất', 'Nghệ thuật', 'Hoạt động trải nghiệm', 'Giáo dục địa phương'];

/** Xếp loại một đầu điểm theo tên cột — giống hệt hàm kindOf ở index.html */
function phanLoaiDiem(loai) {
  const s = boDau(String(loai || '')).toLowerCase();
  if (/tb|trung binh/.test(s)) return 'TB';
  if (/cuoi ky|cuoi ki|ck\b|thi cuoi/.test(s)) return 'CK';
  if (/giua ky|giua ki|gk\b|thi giua/.test(s)) return 'GK';
  return 'TX';
}

/**
 * TBM của một môn theo Thông tư 22/2021:
 *   (Σ điểm thường xuyên + 2×GK + 3×CK) / (số đầu điểm TX + 5)
 * Nếu sổ điểm đã có sẵn dòng TB thì dùng số chính thức đó.
 * Dùng đúng công thức của trang tra cứu để điểm hiển thị và thứ hạng luôn khớp nhau.
 */
function tbmMotMon(items) {
  const tx = [], gk = [], ck = [];
  let chinhThuc = null;
  items.forEach(function (it) {
    const n = parseFloat(String(it.diemSo == null ? '' : it.diemSo).replace(',', '.'));
    if (isNaN(n)) return;
    const k = phanLoaiDiem(it.loaiDiem);
    if (k === 'TB') chinhThuc = n;
    else if (k === 'CK') ck.push(n);
    else if (k === 'GK') gk.push(n);
    else tx.push(n);
  });
  if (chinhThuc !== null) return chinhThuc;
  let tu = tx.reduce(function (a, b) { return a + b; }, 0), mau = tx.length;
  if (gk.length) { tu += 2 * gk[0]; mau += 2; }
  if (ck.length) { tu += 3 * ck[ck.length - 1]; mau += 3; }
  if (!mau) return null;
  return Math.round((tu / mau) * 10) / 10;
}

/**
 * Tính TBM TỔNG cho toàn bộ học sinh trong một học kỳ:
 * bỏ 4 môn Đ/CĐ, lấy trung bình TBM của các môn còn lại.
 * Trả về { ds: [{ma,ten,lop,khoi,tbm,soMon}], siSo: {lop: sĩ số} }
 */
function tinhTbmToanTruong(ss, namHoc, hocKy) {
  const siSo = {};
  const shHoso = ss.getSheetByName(TAB.HOSO);
  if (shHoso && shHoso.getLastRow() > 1) {
    const lops = shHoso.getRange(2, 4, shHoso.getLastRow() - 1, 1).getValues();
    lops.forEach(function (r) {
      const l = String(r[0] || '').trim();
      if (l) siSo[l] = (siSo[l] || 0) + 1;
    });
  }

  const sh = ss.getSheetByName(TAB.DIEM_TONG);
  if (!sh || sh.getLastRow() < 2) return { ds: [], siSo: siSo };

  const tieuDe = docTieuDe(sh);
  const idx = function (ten, macDinh) {
    const i = tieuDe.dau.indexOf(ten);
    return i >= 0 ? i : macDinh;
  };
  const iKhoi = idx('Khoi', 0), iLop = idx('Lop', 1), iMon = idx('Mon', 2), iHK = idx('HocKy', 4),
        iNH = idx('NamHoc', 5), iMa = idx('MaDinhDanh', 6), iTen = idx('HoTen', 7),
        iLoai = idx('LoaiDiem', 8), iDiem = idx('DiemSo', 9);

  const vals = sh.getRange(2, 1, sh.getLastRow() - 1, tieuDe.soCot).getValues();

  // Nhớ kết quả chuẩn hoá học kỳ: hàm này chạy bỏ dấu + regex nên không thể
  // gọi thẳng cho từng dòng của bảng vài chục nghìn dòng.
  const hkCache = Object.create(null);
  const hkCua = function (v) {
    const k = String(v == null ? '' : v);
    if (hkCache[k] === undefined) hkCache[k] = chuanHoaHocKy(k);
    return hkCache[k];
  };

  const the = Object.create(null);
  for (let i = 0; i < vals.length; i++) {
    const row = vals[i];
    const hk = hkCua(row[iHK]);
    if (hocKy && hk && hk !== hocKy) continue;
    const nh = chuanHoaNamHoc(row[iNH]);
    if (namHoc && nh && nh !== namHoc) continue;
    const ma = normId(row[iMa]);
    if (!ma) continue;

    let o = the[ma];
    if (!o) o = the[ma] = { ma: ma, ten: '', lop: '', khoi: '', mon: Object.create(null) };
    const mon = chuanHoaMon(String(row[iMon] || '')) || 'Khác';
    if (!o.mon[mon]) o.mon[mon] = [];
    o.mon[mon].push({ loaiDiem: String(row[iLoai] || ''), diemSo: giaTriO(row[iDiem], true) });
    if (!o.ten) o.ten = suaLoiFont(String(row[iTen] || ''));
    if (!o.lop) o.lop = String(row[iLop] || '').trim();
    if (!o.khoi) o.khoi = String(row[iKhoi] || '').trim();
  }

  const ds = [];
  Object.keys(the).forEach(function (ma) {
    const o = the[ma];
    let tong = 0, dem = 0;
    Object.keys(o.mon).forEach(function (mon) {
      if (MON_DAT_CHUA_DAT.indexOf(mon) !== -1) return;
      const t = tbmMotMon(o.mon[mon]);
      if (t === null) return;
      tong += t; dem++;
    });
    if (!dem) return;
    ds.push({
      ma: ma,
      ten: o.ten || 'Học sinh',
      lop: o.lop,
      khoi: o.khoi || khoiTuLop(o.lop),
      tbm: Math.round((tong / dem) * 100) / 100,
      soMon: dem,
    });
  });

  return { ds: ds, siSo: siSo };
}

/** Sắp xếp giảm dần theo TBM TỔNG và gán hạng (bằng điểm thì đồng hạng) */
function xepHangDanhSach(ds) {
  ds.sort(function (a, b) { return b.tbm - a.tbm || SAP_XEP_VI.compare(a.ten, b.ten); });
  let hang = 0, diemTruoc = null;
  ds.forEach(function (x, i) {
    if (diemTruoc === null || x.tbm !== diemTruoc) { hang = i + 1; diemTruoc = x.tbm; }
    x.hang = hang;
  });
  return ds;
}

/**
 * Thứ hạng của một học sinh trong LỚP và trong KHỐI + top 5 mỗi phạm vi.
 * Kết quả được đệm 10 phút theo từng lớp/khối nên chỉ lần tra cứu đầu tiên
 * của mỗi lớp phải quét bảng điểm; các lượt sau lấy từ bộ đệm.
 */
function layXepHang(ss, namHoc, hocKy, ma, lop, khoi) {
  const cache = CacheService.getScriptCache();
  const theHe = PropertiesService.getScriptProperties().getProperty('CACHE_GEN') || '0';
  const goc = 'XH:' + theHe + ':' + namHoc + ':' + hocKy + ':';

  let dsLop = null, dsKhoi = null, siSo = {};
  try {
    const a = cache.get(goc + 'L:' + lop);
    const b = cache.get(goc + 'K:' + khoi);
    const c = cache.get(goc + 'S');
    if (a) dsLop = JSON.parse(a);
    if (b) dsKhoi = JSON.parse(b);
    if (c) siSo = JSON.parse(c) || {};
  } catch (e) { /* bộ đệm hỏng → tính lại */ }

  if (!dsLop || !dsKhoi) {
    const kq = tinhTbmToanTruong(ss, namHoc, hocKy);
    siSo = kq.siSo || {};
    const theoLop = {}, theoKhoi = {};
    kq.ds.forEach(function (x) {
      if (x.lop) (theoLop[x.lop] = theoLop[x.lop] || []).push(x);
      if (x.khoi) (theoKhoi[x.khoi] = theoKhoi[x.khoi] || []).push(x);
    });
    Object.keys(theoLop).forEach(function (l) {
      xepHangDanhSach(theoLop[l]);
      try { cache.put(goc + 'L:' + l, JSON.stringify(theoLop[l]), 600); } catch (e) {}
    });
    Object.keys(theoKhoi).forEach(function (k) {
      xepHangDanhSach(theoKhoi[k]);
      try { cache.put(goc + 'K:' + k, JSON.stringify(theoKhoi[k]), 600); } catch (e) {}
    });
    try { cache.put(goc + 'S', JSON.stringify(siSo), 600); } catch (e) {}
    dsLop = theoLop[lop] || [];
    dsKhoi = theoKhoi[khoi] || [];
  }

  const tim = function (ds, m) {
    for (let i = 0; i < ds.length; i++) if (ds[i].ma === m) return ds[i];
    return null;
  };
  const toiLop = tim(dsLop, ma);
  const toiKhoi = tim(dsKhoi, ma);

  // Sĩ số khối = tổng sĩ số các lớp thuộc khối đó
  const lopsKhoi = {};
  dsKhoi.forEach(function (x) { if (x.lop) lopsKhoi[x.lop] = 1; });
  const siSoKhoi = Object.keys(lopsKhoi).reduce(function (s, l) {
    return s + (siSo[l] || 0);
  }, 0) || dsKhoi.length;

  const top = function (ds) {
    return ds.slice(0, 5).map(function (x) {
      return { ma: x.ma, ten: x.ten, lop: x.lop, tbm: x.tbm, hang: x.hang };
    });
  };

  return {
    ma: ma,
    tbmTong: toiLop ? toiLop.tbm : null,
    soMon: toiLop ? toiLop.soMon : 0,
    lop: { ten: lop, hang: toiLop ? toiLop.hang : null, siSo: siSo[lop] || dsLop.length },
    khoi: { ten: khoi, hang: toiKhoi ? toiKhoi.hang : null, siSo: siSoKhoi },
    topLop: top(dsLop),
    topKhoi: top(dsKhoi),
  };
}

/* ---- Danh sách GVCN theo lớp (tab GVCN: Lop|GVCN|Email|DienThoai) ---- */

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
  return { lop: lop, gv: suaLoiFont(gv), email: email, phone: chuanHoaSdt(phone) };
}

/**
 * Chuẩn hoá số điện thoại Việt Nam.
 *
 * LỖI ĐÃ SỬA: ô số điện thoại trong Sheet để định dạng tự động nên Sheets lưu
 * "0979956715" thành số 979956715 → mất số 0 đầu, trang tra cứu hiện
 * "SĐT: 979956715". Số di động Việt Nam có 10 chữ số và bắt đầu bằng 0,
 * nên nếu đọc ra 9 chữ số thì thêm lại số 0; cũng quy +84… về dạng 0….
 */
function chuanHoaSdt(v) {
  let s = String(v == null ? '' : v).trim();
  if (!s) return '';
  s = s.replace(/[^\d+]/g, '');
  if (/^\+?84/.test(s)) s = '0' + s.replace(/^\+?84/, '');
  s = s.replace(/\D/g, '');
  if (s.length === 9) s = '0' + s;
  return s;
}

/** Nhận văn bản nhiều dòng dạng "8A1 | Trần Văn B" hoặc dán từ Excel (tab) */
function luuGvcn(text) {
  const ss = moSheet();
  damBaoCotGvcn(ss);
  const sh = taoTabVoiHeader(ss, TAB.GVCN, HEADER_GVCN);
  const dong = [];
  String(text || '').split(/\r?\n/).forEach(function (line) {
    const d = tachDongGvcn(line);
    if (d) dong.push([d.lop, d.gv, d.email, d.phone]);
  });
  if (!dong.length) {
    return { error: 'Không đọc được dòng nào hợp lệ. Mỗi dòng cần dạng: 8A1 | Tên giáo viên | email | số điện thoại' };
  }
  sh.clearContents();
  sh.getRange(1, 1, 1, 4).setValues([HEADER_GVCN]).setFontWeight('bold').setBackground('#dbeafe');
  sh.getRange(2, 1, dong.length, 4).setValues(dong);
  sh.setFrozenRows(1);
  __GVCN_MAP = null; // bỏ bộ đệm trong bộ nhớ để lần đọc sau thấy dữ liệu mới
  // Điền ngay cột GVCN trong HOSO để danh sách chủ nhiệm có tác dụng tức thì
  const soHs = capNhatGvcnChoHoso(ss);
  bumpTheHe();
  ghiNhatKy('GVCN', 'Cập nhật danh sách giáo viên chủ nhiệm cho ' + dong.length + ' lớp (đã điền ' + soHs + ' hồ sơ)', { soDong: dong.length });
  return {
    ok: true,
    msg: 'Đã lưu danh sách GVCN cho ' + dong.length + ' lớp và điền vào ' + soHs + ' hồ sơ học sinh.',
    soLop: dong.length,
  };
}

/** Xóa toàn bộ điểm (tab DIEM_TONG) — giữ lại hồ sơ học sinh */
function xoaToanBoDiem() {
  const ss = moSheet();
  const shDt = taoTabVoiHeader(ss, TAB.DIEM_TONG, HEADER_DIEM);
  ghiBangDiem(shDt, []);
  bumpTheHe();
  ghiMeta(ss, 'CAP_NHAT', bayGio() + ' (đã xóa toàn bộ điểm)');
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

/**
 * Cấp phiên đăng nhập mới.
 * Mọi phản hồi đều kèm `code` bằng CHỮ KHÔNG DẤU để trình duyệt nhận biết
 * chính xác nguyên nhân, không phụ thuộc nội dung tiếng Việt.
 */
function moPhienAdmin(macDinh) {
  const token = Utilities.getUuid();
  CacheService.getScriptCache().put('ADMTOK:' + token, '1', TOKEN_GIAY);
  try { ghiNhatKy('Đăng nhập', 'Đăng nhập quản trị thành công', ''); } catch (e) {}
  return { ok: true, token: token, macDinh: !!macDinh, code: 'OK' };
}

/**
 * Đăng nhập quản trị.
 *
 * Quy tắc (đã sửa để không bao giờ tự khóa mình ngoài):
 *   1. Đúng mật khẩu hiện tại  → vào, kể cả khi đang bị khóa.
 *   2. Đúng mật khẩu mặc định  → vào + đặt lại mật khẩu hiện tại về mặc định,
 *      CHỈ KHI chưa từng đổi mật khẩu. Đây là "cửa dự phòng" tạm thời.
 *   3. Sai → đếm, quá 5 lần thì khóa 10 phút.
 *
 * Vì sao bỏ cách cũ: cách cũ dùng hằng số PHIEN_BAN_MAT_KHAU và lưu vào
 * MK_VERSION. Hằng số đó TRÙNG với chính mật khẩu ('ntb2027') nên chỉ đặt lại
 * được đúng lần đầu tiên; sau đó MK_VERSION luôn bằng hằng số → không bao giờ
 * đặt lại nữa → quên mật khẩu là mất đường vào vĩnh viễn.
 */
function dangNhapAdmin(pwRaw) {
  const pw = String(pwRaw == null ? '' : pwRaw).trim();
  const cache = CacheService.getScriptCache();
  const props = PropertiesService.getScriptProperties();

  const hienTai = props.getProperty('ADMIN_PASSWORD') || MAT_KHAU_MAC_DINH;
  const daDoiMatKhau = props.getProperty('DA_DOI_MAT_KHAU') === '1';

  // 1) Mật khẩu hiện tại — luôn được vào, kể cả khi bộ đếm đang khóa
  if (pw && pw === hienTai) {
    cache.remove('SAI_MK');
    return moPhienAdmin(hienTai === MAT_KHAU_MAC_DINH);
  }

  // 2) Mật khẩu mặc định — cửa dự phòng, tự tắt sau khi bạn đổi mật khẩu lần đầu
  if (pw && !daDoiMatKhau && pw === MAT_KHAU_MAC_DINH) {
    props.setProperty('ADMIN_PASSWORD', MAT_KHAU_MAC_DINH);
    cache.remove('SAI_MK');
    return moPhienAdmin(true);
  }

  // 3) Sai mật khẩu
  const soSai = Number(cache.get('SAI_MK') || '0');
  if (soSai >= 5) {
    return { error: 'Đã khóa tạm thời do nhập sai nhiều lần. Thử lại sau 10 phút.', code: 'LOCKED' };
  }
  cache.put('SAI_MK', String(soSai + 1), 600);
  const conLai = 5 - soSai - 1;
  return {
    error: 'Mật khẩu không đúng.' + (conLai > 0 ? ' Còn ' + conLai + ' lần thử.' : ''),
    code: 'WRONG_PASSWORD',
  };
}

/**
 * CHẠY TAY TRONG APPS SCRIPT KHI QUÊN MẬT KHẨU.
 * Chọn hàm này ở thanh trên rồi bấm Run — không cần triển khai lại web app.
 * Tác dụng: đặt mật khẩu về MAT_KHAU_MAC_DINH, xóa cờ "đã đổi mật khẩu"
 * và mở khóa đăng nhập ngay lập tức.
 */
function datLaiMatKhau() {
  const props = PropertiesService.getScriptProperties();
  props.setProperty('ADMIN_PASSWORD', MAT_KHAU_MAC_DINH);
  props.deleteProperty('DA_DOI_MAT_KHAU');
  props.deleteProperty('MK_VERSION');
  CacheService.getScriptCache().remove('SAI_MK');
  const msg = 'Đã đặt lại mật khẩu quản trị về: ' + MAT_KHAU_MAC_DINH + ' (đã mở khóa đăng nhập).';
  Logger.log(msg);
  return msg;
}

function kiemTraToken(token) {
  return !!(token && CacheService.getScriptCache().get('ADMTOK:' + token));
}

function canBo(token, fn) {
  if (!kiemTraToken(token)) return { error: 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.', code: 'PHIEN_HET_HAN' };
  return fn();
}

function doiMatKhau(oldPw, newPw) {
  if (String(newPw).length < 6) return { error: 'Mật khẩu mới phải từ 6 ký tự trở lên.', code: 'SHORT_PASSWORD' };
  const props = PropertiesService.getScriptProperties();
  const dung = props.getProperty('ADMIN_PASSWORD') || MAT_KHAU_MAC_DINH;
  if (oldPw !== dung) return { error: 'Mật khẩu hiện tại không đúng.', code: 'WRONG_PASSWORD' };
  props.setProperty('ADMIN_PASSWORD', newPw);
  // Từ đây mật khẩu mặc định KHÔNG còn dùng được nữa (đúng như bạn muốn: chỉ tạm thời)
  props.setProperty('DA_DOI_MAT_KHAU', '1');
  try { ghiNhatKy('Mật khẩu', 'Đổi mật khẩu quản trị', ''); } catch (e) {}
  return { ok: true, msg: 'Đã đổi mật khẩu admin. Mật khẩu mặc định không còn hiệu lực.' };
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
    // Đếm từ DANH_MUC (vài trăm dòng) + HOSO thay vì quét toàn bộ DIEM_TONG
    // (vài chục nghìn dòng × 3 cột) như trước — đây là nguyên nhân trang quản trị chậm.
    const khois = {}, lops = {};
    dm.forEach(function (r) {
      const k = String(r['Khoi'] || '').trim();
      const l = String(r['Lop'] || '').trim();
      if (k) khois[k] = 1;
      if (l) lops[l] = 1;
    });
    const shHoso = ss.getSheetByName(TAB.HOSO);
    thongKe = {
      soKhoi: Object.keys(khois).length,
      soLop: Object.keys(lops).length,
      soMon: dm.length, // mỗi dòng danh mục = 1 tab Lớp–Môn của giáo viên
      soHocSinh: shHoso ? Math.max(shHoso.getLastRow() - 1, 0) : 0,
    };
    try { cache.put(khoaDash, JSON.stringify(thongKe), 120); } catch (e) {}
  }

  const gvcnMap = docGvcnChiTiet(ss);
  const gvcnText = Object.keys(gvcnMap).sort(function (a, b) {
    return SAP_XEP_VI.compare(String(a), String(b));
  }).map(function (l) {
    const g = gvcnMap[l] || {};
    // Giữ đủ 4 cột để email/SĐT không bị lệch khi tải lại trang
    return (g.email || g.phone)
      ? [l, g.ten || '', g.email || '', g.phone || ''].join(' | ')
      : (l + ' - ' + (g.ten || ''));
  }).join('\n');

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
    gvcnText: gvcnText,
    thongKe: thongKe,
    baoCao: capNhatBaoCaoThang(ss, false),
  };
}

/**
 * Nạp hàng loạt điểm từ file xuất ra (SMIS/Excel/CSV đã đọc ở trình duyệt).
 * d = { khoi, lop, mon, giaoVien, hocKy, cheDo:'thay'|'them',
 *       rows: [{ ma, hoTen, ngaySinh, lop?, mon?, diem: [{loaiDiem, diemSo}] }] }
 * Ghi trực tiếp vào DIEM_TONG (cheDo='thay' → thay toàn bộ các khối Lớp–Môn–Học kỳ
 * liên quan), tự bổ sung HOSO, lưu thời điểm cập nhật.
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
  const capNhat = bayGio();
  const hangMoi = [];
  const nhomThayThe = {}; // "lop|mon|hocKy|namHoc" → 1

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
  const bang = docBangDiem(ss);
  let vals = bang.vals;
  if ((d.cheDo || 'thay') === 'thay') {
    const thay = nhomThayThe;
    vals = vals.filter(function (r) {
      // Dòng chưa ghi năm học được coi là của năm hiện hành
      const nhRow = chuanHoaNamHoc(String(r[5] || '').trim() || namHoc);
      const key = String(r[1]).trim() + '|' + String(r[2]).trim() + '|' + chuanHoaHocKy(r[4]) + '|' + nhRow;
      return !thay[key];
    });
  }
  ghiBangDiem(bang.sh, vals.concat(hangMoi).sort(soSanhHangDiem));

  // Bổ sung hồ sơ (lớp ghi theo dòng dữ liệu nếu có)
  const daGhi = {};
  const hosoMoi = [];
  d.rows.forEach(function (it) {
    const ma = normId(it.ma || '');
    if (!ma || daGhi[ma]) return;
    daGhi[ma] = 1;
    hosoMoi.push({ ma: ma, hoTen: suaLoiFont(it.hoTen || ''), ngaySinh: it.ngaySinh || '', lop: it.lop || d.lop || '' });
  });
  upsertHoso(ss, hosoMoi);

  ghiMeta(ss, 'CAP_NHAT', capNhat);
  bumpTheHe();
  try { guiThongBaoDiemMoi(nhomThayThe, namHoc, String(d.hocKy || 'HK1'), ss); } catch (e) { console.error(e); }
  ghiNhatKy('Nạp điểm', 'Nạp ' + hangMoi.length + ' điểm (' + Object.keys(nhomThayThe).length + ' nhóm)', hangMoi.length);
  const soNhom = Object.keys(nhomThayThe).length;
  return { ok: true, msg: 'Đã nạp ' + hangMoi.length + ' điểm (' + soNhom + ' nhóm lớp–môn) vào hệ thống.', soHang: hangMoi.length };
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
  CacheService.getScriptCache().remove('TAB_LIST');
  ghiNhatKy('Danh mục', 'Lưu danh mục ' + lop + ' · ' + mon, '');
  return { ok: true, msg: 'Đã lưu "' + lop + ' · ' + mon + '" (tab: ' + tabName + ')', danhMuc: docDanhMuc(ss) };
}

function xoaDanhMuc(tabName, xoaTab) {
  const ss = moSheet();
  const shDm = ss.getSheetByName(TAB.DANH_MUC);
  const vals = shDm.getDataRange().getValues();
  const header = vals[0].map(tenCotChuan);
  const colTab = header.indexOf('TabName');
  let xoaTai = -1;
  for (let i = 1; i < vals.length; i++) {
    if (String(vals[i][colTab]).trim() === String(tabName)) { xoaTai = i + 1; break; }
  }
  if (xoaTai === -1) return { error: 'Không tìm thấy dòng danh mục.' };

  // Chụp lại Lớp/Môn/Học kỳ TRƯỚC khi xóa dòng danh mục.
  // (Bản cũ xóa dòng rồi mới tra lại danh mục để tìm khối điểm → không bao giờ
  //  tìm thấy nên điểm của lớp–môn đã xóa vẫn nằm lại trong DIEM_TONG.)
  const dongXoa = {};
  header.forEach(function (h, i) {
    if (h) dongXoa[h] = String(vals[xoaTai - 1][i] == null ? '' : vals[xoaTai - 1][i]).trim();
  });

  shDm.deleteRow(xoaTai);
  keoLaiSTT(shDm);

  // Xóa khối điểm tương ứng trong DIEM_TONG
  xoaKhoiDiem(ss, dongXoa);

  if (xoaTab) {
    const sh = ss.getSheetByName(String(tabName));
    if (sh) ss.deleteSheet(sh);
  }
  CacheService.getScriptCache().remove('TAB_LIST');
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
    if (name === TAB.DANH_MUC || name === TAB.META) { danhDauDirty(name); return; }
    if (laTabGiaoVien(e.source, name)) danhDauDirty(name);
  } catch (err) { /* onEdit không được phép đổ lỗi */ }
}

/** Trigger mỗi 5 phút: gộp các tab vừa bị sửa vào DIEM_TONG */
function xuLyDongBo() {
  const dirty = layDirty();
  if (!dirty.length) return;
  const ss = moSheet();
  const dsDm = docDanhMuc(ss).filter(function (r) { return dirty.indexOf(r['TabName']) !== -1; });
  if (!dsDm.length) { xoaDirty(dirty); return; } // chỉ có tab hệ thống (DANH_MUC/META) bị sửa

  const kq = dongBoNhieuTab(ss, dsDm, false);
  // Chỉ bỏ dấu "bẩn" khi đã gộp xong: nếu lỗi thì lần chạy sau thử lại,
  // và tab bị sửa trong lúc đang gộp vẫn được giữ lại để gộp tiếp.
  if (kq && !kq.error) xoaDirty(dsDm.map(function (r) { return r['TabName']; }));
}

/** Gộp lại TOÀN BỘ (nút "Đồng bộ ngay" + trigger an toàn mỗi 6 giờ) */
function dongBoTatCa(ghiLog) {
  const ss = moSheet();
  const kq = dongBoNhieuTab(ss, docDanhMuc(ss), ghiLog === true);
  if (kq && !kq.error) layVaXoaDirty(); // mọi thay đổi đã được gộp
  return kq;
}

/**
 * Gộp NHIỀU tab trong MỘT lượt đọc/ghi bảng điểm.
 *
 * Vì sao viết lại: bản cũ gọi dongBoBlock() cho từng tab, mà mỗi lần lại
 * đọc toàn bộ DIEM_TONG → xóa → ghi lại toàn bộ. Với ~30 lớp × 10 môn
 * (300 tab) và vài chục nghìn dòng, "Đồng bộ ngay" phải đọc/ghi Sheet
 * 300 lần → treo nhiều phút. Giờ chỉ đọc 1 lần, gộp trong bộ nhớ, ghi 1 lần.
 */
function dongBoNhieuTab(ss, dsDm, ghiLog) {
  if (!dsDm || !dsDm.length) {
    return { ok: true, msg: 'Chưa có tab giáo viên nào trong danh mục.', soTab: 0 };
  }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { error: 'Hệ thống đang đồng bộ, vui lòng thử lại sau vài giây.' };

  try {
    const meta = docMeta(ss);
    const namHoc = String(meta.NAM_HOC || CAU_HINH_MAC_DINH.NAM_HOC).trim();
    const capNhat = bayGio();
    const bang = docBangDiem(ss);
    const cu = bang.vals;

    let vals = cu;
    const hosoItems = [];
    const trangThai = [];
    const loi = [];
    let soTab = 0;

    dsDm.forEach(function (dm) {
      const kq = gopMotTab(ss, dm, vals, namHoc, capNhat);
      if (kq.error) { loi.push(dm['TabName'] + ': ' + kq.error); return; }
      vals = kq.vals;
      kq.items.forEach(function (it) {
        hosoItems.push({ ma: it.ma, hoTen: it.hoTen, ngaySinh: it.ngaySinh, lop: dm['Lop'] });
      });
      trangThai.push({ tabName: dm['TabName'], soHS: kq.items.length, capNhat: capNhat });
      soTab++;
    });

    if (soTab) {
      vals.sort(soSanhHangDiem);
      let coDoi = false;
      // Chỉ ghi khi nội dung thật sự đổi (bỏ qua cột CapNhat) → đồng bộ định kỳ
      // mà không có ai sửa gì sẽ gần như tức thời thay vì ghi lại vài chục nghìn dòng.
      if (!bangGiongNhau(cu, vals)) {
        ghiBangDiem(bang.sh, vals);
        ghiMeta(ss, 'CAP_NHAT', capNhat);
        coDoi = true;
      }
      if (upsertHoso(ss, hosoItems)) coDoi = true;
      ghiTrangThaiDanhMuc(ss, trangThai);
      if (coDoi) bumpTheHe();
    }

    if (ghiLog) ghiNhatKy('Đồng bộ', 'Đồng bộ ' + soTab + ' tab', soTab);
    return {
      ok: true,
      msg: 'Đã đồng bộ ' + soTab + ' tab (khối/lớp/môn)' + (loi.length ? '. Lỗi: ' + loi.join('; ') : '.'),
      soTab: soTab,
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Gộp MỘT tab GV vào mảng điểm đang giữ trong bộ nhớ.
 * Không đọc/ghi Sheet → gọi 300 lần vẫn nhanh.
 */
function gopMotTab(ss, dm, vals, namHoc, capNhat) {
  const tabName = String(dm['TabName']);
  const sh = ss.getSheetByName(tabName);
  if (!sh) return { error: 'Tab không tồn tại (đã bị đổi tên?)' };

  const items = docTabGiaoVien(sh);
  const monChuan = chuanHoaMon(dm['Mon']);
  const lop = String(dm['Lop']);
  const hocKy = String(dm['HocKy']);
  const khoi = String(dm['Khoi'] || khoiTuLop(lop));
  const gv = dm['GiaoVien'];

  const hangMoi = [];
  items.forEach(function (it) {
    it.diem.forEach(function (d) {
      hangMoi.push([khoi, lop, monChuan, gv, hocKy, namHoc, it.ma, it.hoTen, d.loaiDiem, d.diemSo, capNhat]);
    });
  });

  // Thay khối cũ của (Lop, Mon, HocKy, NamHoc) — dòng chưa ghi năm học coi là năm hiện hành
  const giu = vals.filter(function (r) {
    const cungNam = !String(r[5] || '').trim() || String(r[5]).trim() === namHoc;
    return !(cungNam && String(r[1]).trim() === lop && chuanHoaMon(String(r[2])) === monChuan && String(r[4]).trim() === hocKy);
  });

  return { ok: true, vals: giu.concat(hangMoi), items: items, soHang: hangMoi.length };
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

/**
 * Chuẩn hóa tên môn về tên hiển thị chuẩn: "Ngoạingữ1", "NGOẠI NGỮ 1", "NN1"...
 * Kết quả được nhớ lại theo chuỗi gốc: hàm này từng bị gọi hàng trăm nghìn lần
 * trong lúc sắp xếp/lọc bảng điểm lớn (mỗi lần đều chạy regex + bỏ dấu).
 */
const BANG_MON = {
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
const __MON_CACHE = Object.create(null);

function chuanHoaMon(raw) {
  const goc = String(raw == null ? '' : raw);
  const daCo = __MON_CACHE[goc];
  if (daCo !== undefined) return daCo;

  const s = suaLoiFont(goc);
  const k = boDau(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  let kq = BANG_MON[k];
  if (kq === undefined) {
    // Dự phòng: tên còn sót ký tự lỗi font (lệch 1 ký tự) → lấy tên gần nhất
    kq = timKhoaGan(k) || s.trim();
  }
  __MON_CACHE[goc] = kq;
  return kq;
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
function timKhoaGan(k) {
  if (!k || k.length < 4) return '';
  let ten = '', dTot = 2;
  for (const key in BANG_MON) {
    if (Math.abs(key.length - k.length) > 1) continue;
    const d = khoangCachLevenshtein(k, key);
    if (d < dTot) { dTot = d; ten = BANG_MON[key]; }
  }
  return dTot <= 1 ? ten : '';
}

/** Vị trí sắp xếp của một môn (môn lạ xếp sau cùng, giữ tên gốc) — có nhớ kết quả */
const __THU_TU = Object.create(null);
function thuTuMon(ten) {
  const k = String(ten == null ? '' : ten);
  const daCo = __THU_TU[k];
  if (daCo !== undefined) return daCo;
  const i = DANH_SACH_MON.indexOf(chuanHoaMon(k));
  const v = i === -1 ? 100 : i;
  __THU_TU[k] = v;
  return v;
}

/** So sánh để sắp xếp: KHỐI → LỚP → MÔN (theo thứ tự chương trình) → HỌC KỲ */
function soSanhHangDiem(a, b) {
  const ka = parseInt(a[0], 10) || 0, kb = parseInt(b[0], 10) || 0;
  if (ka !== kb) return ka - kb;
  const l = SAP_XEP_VI.compare(String(a[1]), String(b[1]));
  if (l) return l;
  const ma = thuTuMon(a[2]), mb = thuTuMon(b[2]);
  if (ma !== mb) return ma - mb;
  return SAP_XEP_VI.compare(String(a[4]), String(b[4]));
}

/** Đọc 1 tab GV: cột MaDinhDanh|HoTen(|NgaySinh)|các cột điểm (tên cột = loại điểm) */
/* Các cột thông tin trong tab GV (không phải đầu điểm) — tránh sinh "loại điểm" rác */
const COT_THONG_TIN = {
  STT: 1, Khoi: 1, Lop: 1, Mon: 1, GiaoVien: 1, Email: 1, TabName: 1,
  HocKy: 1, SoHS: 1, NamHoc: 1, CapNhat: 1, CapNhatCuoi: 1, GhiChu: 1,
};

/** Danh sách cột đầu điểm thật sự trong tab GV (1-based) */
function cacCotDiem(headers, colMa, colTen, colNs) {
  const out = [];
  headers.forEach(function (h, c) {
    if (!h || c === colMa || c === colTen || c === colNs) return;
    if (COT_THONG_TIN[h]) return;
    out.push(c + 1);
  });
  return out;
}

/**
 * Ô điểm bị Google Sheets lưu thành NGÀY (gõ "8.8" bị hiểu là 8/8) → trả lại "8.8".
 *
 * Đây là cách khôi phục dữ liệu đã bị hỏng: điểm luôn nằm trong 0–10, nên nếu
 * một ô điểm lại là ngày thì gần như chắc chắn nó được sinh ra từ chuỗi "D.M"
 * (ngày = phần nguyên, tháng = phần thập phân). Ví dụ:
 *   8.8  → 08/08/2026 → trả lại "8.8"
 *   8.10 → 08/10/2026 → trả lại "8.10"
 *   10.5 → 10/05/2026 → trả lại "10.5"
 * Ngày > 10 không thể là điểm nên bỏ qua (trả null).
 */
function diemTuNgay(v) {
  if (Object.prototype.toString.call(v) !== '[object Date]') return null;
  const ngay = v.getDate(), thang = v.getMonth() + 1;
  if (ngay < 1 || ngay > 10) return null;
  if (thang < 1 || thang > 12) return null;
  return ngay + '.' + thang;
}

/** Chuyển một ô thành chuỗi, có xử lý riêng cho cột điểm */
function giaTriO(v, laCotDiem) {
  if (v === undefined || v === null) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') {
    if (laCotDiem) {
      const diem = diemTuNgay(v);
      if (diem) return diem;
    }
    try { return Utilities.formatDate(v, 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy'); } catch (e) { return ''; }
  }
  return String(v).trim();
}

/** Có ô điểm nào đang bị lưu dưới dạng NGÀY không? (để chữa định dạng) */
function coDiemKieuNgay(vals, cotDiem) {
  for (let i = 1; i < vals.length; i++) {
    for (let k = 0; k < cotDiem.length; k++) {
      if (Object.prototype.toString.call(vals[i][cotDiem[k] - 1]) === '[object Date]') return true;
    }
  }
  return false;
}

/**
 * Cột điểm có đang mang ĐỊNH DẠNG ngày không?
 * Trường hợp này khác với ô kiểu ngày: giá trị vẫn là số 8.5 nhưng Sheet hiển thị
 * thành 08/01/1900. Kiểm tra 1 lần cho mỗi tab rồi ghi nhớ 6 giờ để không làm
 * chậm các lần đồng bộ sau.
 */
function coDinhDangNgay(sh, cotDiem, soDong) {
  if (!cotDiem.length || soDong < 1) return false;
  const cache = CacheService.getScriptCache();
  const khoa = 'FMT:' + sh.getName();
  if (cache.get(khoa)) return false;
  try {
    const c1 = Math.min.apply(null, cotDiem);
    const c2 = Math.max.apply(null, cotDiem);
    const fmts = sh.getRange(2, c1, soDong, c2 - c1 + 1).getNumberFormats();
    for (let i = 0; i < fmts.length; i++) {
      for (let j = 0; j < fmts[i].length; j++) {
        if (/[dy]/i.test(String(fmts[i][j] || ''))) return true;
      }
    }
    try { cache.put(khoa, '1', 21600); } catch (e) {}
    return false;
  } catch (e) {
    return false; // không đọc được định dạng thì bỏ qua, không làm hỏng việc đọc điểm
  }
}

function docTabGiaoVien(sh) {
  // Đọc GIÁ TRỊ THẬT (getValues) chứ không phải giá trị hiển thị: nhờ vậy ô điểm
  // đang bị định dạng ngày vẫn đọc ra được số gốc và khôi phục lại đúng điểm.
  let vals = sh.getDataRange().getValues();
  if (vals.length < 2) return [];
  // Chuẩn hoá tiêu đề: "Mã định danh" / "MÃ£ Ä‘á»‹nh danh" / "MaDinhDanh" đều hiểu như nhau
  let headers = vals[0].map(function (c) { return tenCotChuan(c); });
  const colMa = headers.indexOf('MaDinhDanh') === -1 ? 0 : headers.indexOf('MaDinhDanh');
  const colTen = headers.indexOf('HoTen');
  const colNs = headers.indexOf('NgaySinh');

  const cotDiem = cacCotDiem(headers, colMa, colTen, colNs);

  // Tự chữa định dạng: nếu cột điểm đang là kiểu Ngày thì đổi về chữ để
  // giáo viên nhìn thấy "8.8" thay vì "08/08/2026" (giá trị đã khôi phục ở dưới).
  if (coDiemKieuNgay(vals, cotDiem) || coDinhDangNgay(sh, cotDiem, vals.length - 1)) {
    datDinhDangChu(sh, cotDiem, Math.max(vals.length + 50, 500));
  }

  const items = [];
  for (let i = 1; i < vals.length; i++) {
    const ma = normId(giaTriO(vals[i][colMa], false));
    if (!ma) continue;
    const diem = [];
    cotDiem.forEach(function (c) {
      const v = giaTriO(vals[i][c - 1], true);
      if (v !== '') diem.push({ loaiDiem: headers[c - 1], diemSo: v });
    });
    items.push({
      ma: ma,
      hoTen: colTen >= 0 ? suaLoiFont(giaTriO(vals[i][colTen], false)) : '',
      ngaySinh: colNs >= 0 ? giaTriO(vals[i][colNs], false) : '',
      diem: diem,
    });
  }
  return items;
}

/**
 * Bổ sung/cập nhật hồ sơ học sinh. items: [{ ma, hoTen, ngaySinh, lop }]
 * Chỉ ghi Sheet khi thật sự có thay đổi. Trả về true nếu đã ghi.
 *
 * Cột GVCN được điền tự động từ danh mục giáo viên chủ nhiệm theo lớp
 * (trước đây luôn ghi rỗng nên cột GVCN trong HOSO trống trơn).
 */
function upsertHoso(ss, items) {
  if (!items || !items.length) return false;
  const sh = taoTabVoiHeader(ss, TAB.HOSO, HEADER_HOSO);
  const vals = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues() : [];
  const chiSo = {};
  vals.forEach(function (r, i) { chiSo[normId(r[0])] = i; });

  const gvcnTheoLop = docGvcnChiTiet(ss);
  const tenGvcn = function (lop) {
    const g = gvcnTheoLop[String(lop || '').trim()];
    return g && g.ten ? g.ten : '';
  };

  let thayDoi = false;
  items.forEach(function (it) {
    if (!it.ma) return;
    const lop = String(it.lop || '').trim();
    const gvcn = tenGvcn(lop);
    if (chiSo[it.ma] === undefined) {
      chiSo[it.ma] = vals.length;
      vals.push([it.ma, it.hoTen || '', it.ngaySinh || '', lop, gvcn]);
      thayDoi = true;
    } else {
      const r = vals[chiSo[it.ma]];
      if (it.hoTen && !r[1]) { r[1] = it.hoTen; thayDoi = true; }
      if (it.ngaySinh && !r[2]) { r[2] = it.ngaySinh; thayDoi = true; }
      if (it.lop && !r[3]) { r[3] = it.lop; thayDoi = true; }
      // GVCN: điền khi trống, hoặc cập nhật khi danh sách chủ nhiệm đã thay đổi
      const lopHienTai = String(r[3] || lop).trim();
      const gvcnDung = tenGvcn(lopHienTai);
      if (gvcnDung && String(r[4] || '').trim() !== gvcnDung) { r[4] = gvcnDung; thayDoi = true; }
    }
  });
  if (!thayDoi) return false;

  vals.sort(function (a, b) {
    const l = SAP_XEP_VI.compare(String(a[3]), String(b[3]));
    if (l) return l;
    return SAP_XEP_VI.compare(String(a[1]), String(b[1]));
  });
  sh.clearContents();
  sh.getRange(1, 1, 1, 5).setValues([HEADER_HOSO]).setFontWeight('bold').setBackground('#dbeafe');
  sh.getRange(2, 1, vals.length, 5).setValues(vals);
  sh.setFrozenRows(1);
  datDinhDangChu(sh, [1], Math.max(vals.length + 100, 1000)); // mã định danh giữ số 0 đầu
  return true;
}

/**
 * Điền cột GVCN trong HOSO theo danh sách chủ nhiệm hiện tại.
 * Gọi ngay sau khi lưu danh sách GVCN để không phải chờ lần đồng bộ kế tiếp.
 */
function capNhatGvcnChoHoso(ss) {
  const sh = ss.getSheetByName(TAB.HOSO);
  if (!sh || sh.getLastRow() < 2) return 0;
  const gvcnTheoLop = docGvcnChiTiet(ss);
  const vals = sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues();
  let soSua = 0;
  for (let i = 0; i < vals.length; i++) {
    const g = gvcnTheoLop[String(vals[i][3] || '').trim()];
    const ten = g && g.ten ? g.ten : '';
    if (ten && String(vals[i][4] || '').trim() !== ten) { vals[i][4] = ten; soSua++; }
  }
  if (soSua) sh.getRange(2, 1, vals.length, 5).setValues(vals);
  return soSua;
}

/** Xóa khối điểm của một dòng danh mục (nhận thẳng { Lop, Mon, HocKy }) */
function xoaKhoiDiem(ss, dm) {
  if (!dm || !dm['Lop'] || !dm['Mon']) return;
  const bang = docBangDiem(ss);
  const mon = chuanHoaMon(dm['Mon']);
  const vals = bang.vals.filter(function (r) {
    return !(String(r[1]).trim() === String(dm['Lop']).trim() && chuanHoaMon(String(r[2])) === mon && String(r[4]).trim() === String(dm['HocKy']).trim());
  });
  if (vals.length === bang.vals.length) return; // không có dòng nào cần xóa
  ghiBangDiem(bang.sh, vals);
  bumpTheHe();
}

/* ---- danh sách tab "bẩn" (đánh dấu trong onEdit) ---- */

function danhDauDirty(name) {
  const cache = CacheService.getScriptCache();
  const danhSach = JSON.parse(cache.get('DIRTY_LIST') || '[]');
  if (danhSach.indexOf(name) === -1) {
    danhSach.push(name);
    cache.put('DIRTY_LIST', JSON.stringify(danhSach), 21600);
  }
}

function layDirty() {
  return JSON.parse(CacheService.getScriptCache().get('DIRTY_LIST') || '[]');
}

/** Bỏ dấu "bẩn" cho đúng những tab vừa gộp xong (giữ lại tab bị sửa trong lúc gộp) */
function xoaDirty(ds) {
  if (!ds || !ds.length) return;
  const cache = CacheService.getScriptCache();
  const con = layDirty().filter(function (n) { return ds.indexOf(n) === -1; });
  if (con.length) cache.put('DIRTY_LIST', JSON.stringify(con), 21600);
  else cache.remove('DIRTY_LIST');
}

function layVaXoaDirty() {
  const cache = CacheService.getScriptCache();
  const ds = layDirty();
  if (ds.length) cache.remove('DIRTY_LIST');
  return ds;
}

function laTabGiaoVien(ss, name) {
  const cache = CacheService.getScriptCache();
  let ds = cache.get('TAB_LIST');
  if (!ds) {
    if (!ss) return false;
    ds = JSON.stringify(docDanhMuc(ss).map(function (r) { return r['TabName']; }));
    cache.put('TAB_LIST', ds, 3600);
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

  taoTabVoiHeader(ss, TAB.DANH_MUC, HEADER_DANH_MUC);
  taoTabVoiHeader(ss, TAB.DIEM_TONG, HEADER_DIEM);
  taoTabVoiHeader(ss, TAB.HOSO, HEADER_HOSO);
  taoTabVoiHeader(ss, TAB.GVCN, HEADER_GVCN);
  taoTabVoiHeader(ss, TAB.NHAT_KY, HEADER_NHAT_KY);
  taoTabVoiHeader(ss, TAB.THONG_KE, HEADER_THONG_KE);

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

  keoLaiSTT(ss.getSheetByName(TAB.DANH_MUC));
  caiTrigger();
  dongBoTatCa();
  khoaTabQuanTri(ss);

  Logger.log('Cài đặt xong! Mật khẩu admin mặc định: ' + MAT_KHAU_MAC_DINH + ' — hãy đổi trong trang admin.');
}

function caiTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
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
  // Cột điểm và mã định danh để định dạng CHỮ: giáo viên gõ 8.5 sẽ giữ đúng "8.5",
  // không bị Sheets đổi thành ngày 08/01/1900.
  datDinhDangChu(sh, [1, 4, 5, 6, 7], 1000);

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

/** Đọc tiêu đề 1 sheet → tên cột chuẩn hoá + vị trí các cột "lạ" */
function docTieuDe(sh) {
  const lc = Math.max(sh.getLastColumn(), 1);
  const dau = sh.getRange(1, 1, 1, lc).getDisplayValues()[0].map(function (c, i) {
    return tenCotChuan(c) || ('cot' + i);
  });
  const cotLa = [];
  dau.forEach(function (k, i) { if (!TEN_COT_CHUAN[k]) cotLa.push(i); });
  return { dau: dau, cotLa: cotLa, soCot: dau.length };
}

/** Chuyển 1 dòng thô thành object theo tên cột (đồng thời lưu vị trí dự phòng) */
/** Chuyển một ô thành chuỗi an toàn: ô kiểu Ngày → dd/MM/yyyy, số → giữ nguyên */
function giaTriChu(v) {
  if (v === undefined || v === null) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') {
    try { return Utilities.formatDate(v, 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy'); } catch (e) { return ''; }
  }
  return String(v).trim();
}

function taoDong(row, dau, cotLa) {
  const obj = {};
  for (let i = 0; i < row.length; i++) {
    const v = suaLoiFont(giaTriChu(row[i]));
    const k = dau[i] || ('cot' + i);
    if (obj[k] === undefined) obj[k] = v;   // tiêu đề trùng nhau: giữ cột đầu tiên
  }
  for (let j = 0; j < cotLa.length; j++) {
    const i = cotLa[j];
    obj['__c' + i] = suaLoiFont(giaTriChu(row[i]));
  }
  // Số cột thật của bảng: dùng để nhận biết bảng cũ 10 cột (chưa có NamHoc)
  obj.__n = row.length;
  return obj;
}

/**
 * Tìm số dòng (thật, tính từ 2) có giá trị ở cột iCot khớp mã định danh.
 *
 * Ưu tiên để MÁY CHỦ tự tìm (TextFinder): không phải tải cả cột về trình
 * xử lý. Với bảng điểm vài chục nghìn dòng, đọc cả cột là một trong những
 * chi phí lớn nhất của mỗi lượt tra cứu. Nếu TextFinder không dùng được
 * (hoặc không khớp) thì tự lùi về cách đọc cột như cũ — kết quả không đổi.
 */
function timDongTheoMa(sh, iCot, id) {
  const soDong = sh.getLastRow() - 1;
  if (soDong < 1) return [];
  const cot = sh.getRange(2, iCot + 1, soDong, 1);

  const khongSo0 = String(id).replace(/^0+/, '');
  if (khongSo0) {
    try {
      const mau = '^0*' + khongSo0.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$';
      const thay = cot.createTextFinder(mau).useRegularExpression(true).findAll();
      if (thay.length) return thay.map(function (r) { return r.getRow(); });
    } catch (e) { /* TextFinder không khả dụng → đọc cột bên dưới */ }
  }

  const vals = cot.getValues();
  const out = [];
  for (let i = 0; i < vals.length; i++) {
    if (khopMa(vals[i][0], id)) out.push(i + 2);
  }
  return out;
}

function docSheet(ss, ten) {
  const sh = ss.getSheetByName(ten);
  if (!sh || sh.getLastRow() < 2) return [];
  const tieuDe = docTieuDe(sh);
  const giaTri = sh.getRange(2, 1, sh.getLastRow() - 1, tieuDe.soCot).getDisplayValues();
  return giaTri.map(function (row) { return taoDong(row, tieuDe.dau, tieuDe.cotLa); });
}

/**
 * Đọc danh mục lớp–môn (mỗi dòng = 1 tab giáo viên).
 *
 * LỖI ĐÃ SỬA: bản trước lọc `if (r['TabName'])` và dùng thẳng r['Khoi'].
 * Dòng nào chưa nhập TabName (hoặc TabName bị xóa) sẽ bị loại khỏi danh sách,
 * còn Khối để trống thì đếm ra 0 → trang quản trị hiện Khối/Lớp/Lớp×Môn = 0
 * dù tab giáo viên vẫn có trong Sheet. Giờ tự suy ra:
 *   Khối     ← lấy số đầu của tên lớp (8A1 → 8)
 *   TabName  ← "Lớp-Môn" (8A1-Toán)
 *   Học kỳ   ← HK1
 */
function docDanhMuc(ss) {
  const rows = docSheet(ss, TAB.DANH_MUC).map(function (r) {
    const lop = String(r['Lop'] || '').trim();
    const mon = String(r['Mon'] || '').trim();
    if (!String(r['Khoi'] || '').trim()) r['Khoi'] = khoiTuLop(lop);
    if (!String(r['TabName'] || '').trim()) r['TabName'] = lop && mon ? (lop + '-' + mon) : '';
    if (!String(r['HocKy'] || '').trim()) r['HocKy'] = 'HK1';
    return r;
  }).filter(function (r) {
    return String(r['TabName'] || '').trim() !== '';
  });

  return rows.sort(function (a, b) {
    const ka = parseInt(a['Khoi'], 10) || 0, kb = parseInt(b['Khoi'], 10) || 0;
    if (ka !== kb) return ka - kb;
    const l = SAP_XEP_VI.compare(String(a['Lop']), String(b['Lop']));
    if (l) return l;
    return SAP_XEP_VI.compare(String(a['Mon']), String(b['Mon']));
  });
}

function docMeta(ss) {
  if (__META) return __META;
  const m = {};
  docSheet(ss, TAB.META).forEach(function (r) { if (r['Khoa']) m[r['Khoa']] = r['GiaTri'] || ''; });
  __META = m;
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
      if (__META) __META[khoa] = giaTri;
      return;
    }
  }
  sh.getRange(sh.getLastRow() + 1, 1, 1, 2).setValues([[khoa, giaTri]]);
  if (__META) __META[khoa] = giaTri;
}

function ghiDongDanhMuc(ss, moi, stt) {
  const sh = ss.getSheetByName(TAB.DANH_MUC) || (function () {
    const s = ss.insertSheet(TAB.DANH_MUC);
    s.getRange(1, 1, 1, 11).setValues([HEADER_DANH_MUC]);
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

/** Cập nhật SoHS + CapNhatCuoi cho nhiều dòng danh mục trong MỘT lần ghi */
function ghiTrangThaiDanhMuc(ss, ds) {
  if (!ds || !ds.length) return;
  const sh = ss.getSheetByName(TAB.DANH_MUC);
  if (!sh || sh.getLastRow() < 2) return;
  const lc = Math.max(sh.getLastColumn(), 1);
  const header = sh.getRange(1, 1, 1, lc).getDisplayValues()[0].map(tenCotChuan);
  const iTab = header.indexOf('TabName'), iSo = header.indexOf('SoHS'), iCn = header.indexOf('CapNhatCuoi');
  if (iTab < 0 || iSo < 0 || iCn < 0) return;

  const vals = sh.getRange(2, 1, sh.getLastRow() - 1, lc).getValues();
  const map = {};
  ds.forEach(function (x) { map[x.tabName] = x; });

  let coDoi = false;
  for (let i = 0; i < vals.length; i++) {
    const x = map[String(vals[i][iTab]).trim()];
    if (!x) continue;
    const soMoi = x.soHS ? String(x.soHS) : '';
    if (String(vals[i][iSo]) !== soMoi) { vals[i][iSo] = soMoi; coDoi = true; }
    if (String(vals[i][iCn]) !== x.capNhat) { vals[i][iCn] = x.capNhat; coDoi = true; }
  }
  if (coDoi) sh.getRange(2, 1, vals.length, lc).setValues(vals);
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

/**
 * Đặt định dạng CHỮ (plain text) cho các cột chỉ định — cacCot tính từ 1.
 *
 * Vì sao cần: Google Sheets tự nhận dạng kiểu dữ liệu. Nếu cột điểm đang ở
 * định dạng Ngày (do lần trước có dữ liệu dạng 05/03/2012), thì con số 8.5
 * sẽ bị hiển thị thành "08/01/1900". Đặt định dạng chữ thì 8.5 luôn là "8.5".
 * Đây chỉ là định dạng hiển thị — giá trị số bên dưới được giữ nguyên.
 */
function datDinhDangChu(sh, cacCot, soDong) {
  if (!sh || !cacCot || !cacCot.length) return;
  const n = Math.max(Number(soDong) || 0, 2);
  cacCot.forEach(function (c) {
    try { sh.getRange(2, c, n, 1).setNumberFormat('@'); } catch (e) { /* bỏ qua cột không hợp lệ */ }
  });
}

/**
 * Chữa định dạng các cột "dễ bị Sheets đổi kiểu" trong tab hệ thống:
 * điểm số và mã định danh (mã phải giữ số 0 ở đầu).
 * KHÔNG đụng tới cột NgàySinh — cột đó cần giữ đúng kiểu ngày.
 */
function suaDinhDangCotDiem(ss) {
  const sh = ss.getSheetByName(TAB.DIEM_TONG);
  if (sh && sh.getLastRow() > 0) {
    datDinhDangChu(sh, [7, 10], Math.max(sh.getLastRow() + 100, 1000)); // MaDinhDanh, DiemSo
  }
  const hs = ss.getSheetByName(TAB.HOSO);
  if (hs && hs.getLastRow() > 0) {
    datDinhDangChu(hs, [1], Math.max(hs.getLastRow() + 100, 1000)); // MaDinhDanh
  }
  // Nhật ký: cột Thời gian để dạng chữ, tránh Sheets đổi thành giá trị ngày
  const nk = ss.getSheetByName(TAB.NHAT_KY);
  if (nk && nk.getLastRow() > 0) {
    datDinhDangChu(nk, [1], Math.max(nk.getLastRow() + 100, 1000));
  }
  // Báo cáo: cột Tháng dạng "2026-12" rất dễ bị hiểu thành ngày
  const tk = ss.getSheetByName(TAB.THONG_KE);
  if (tk && tk.getLastRow() > 0) {
    datDinhDangChu(tk, [1], Math.max(tk.getLastRow() + 100, 1000));
  }
}

/* ---- bảng điểm: đọc / ghi một lần cho cả lượt đồng bộ ---- */

function docBangDiem(ss) {
  damBaoCotNamHoc(ss);
  const sh = taoTabVoiHeader(ss, TAB.DIEM_TONG, HEADER_DIEM);
  const soDong = sh.getLastRow() - 1;
  return { sh: sh, vals: soDong > 0 ? sh.getRange(2, 1, soDong, 11).getValues() : [] };
}

function ghiBangDiem(sh, vals) {
  sh.clearContents();
  sh.getRange(1, 1, 1, 11).setValues([HEADER_DIEM]).setFontWeight('bold').setBackground('#dbeafe');
  sh.setFrozenRows(1);
  // Đặt định dạng chữ TRƯỚC khi ghi: nếu để định dạng tự động, "8.5" bị Sheets
  // hiểu là ngày 08/01/1900 và cả cột điểm hiển thị thành ngày tháng.
  datDinhDangChu(sh, [7, 10], Math.max((vals ? vals.length : 0) + 100, 1000));
  if (vals.length) sh.getRange(2, 1, vals.length, 11).setValues(vals);
}

/** So sánh 2 bảng điểm, BỎ QUA cột CapNhat (thời điểm đồng bộ) */
function bangGiongNhau(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    for (let j = 0; j < 11; j++) {
      if (j === 10) continue;
      if (String(x[j]) !== String(y[j])) return false;
    }
  }
  return true;
}

/* ---- chống spam & bộ đệm thế hệ ---- */

function normId(s) { return String(s || '').replace(/\s+/g, '').toUpperCase(); }

/**
 * Chống spam tra cứu. Trả về chuỗi lỗi (rỗng = được phép tra).
 * - Mỗi mã định danh nghỉ TRANH_GIAY giây giữa 2 lượt.
 * - Hạn mức ngày đếm chung toàn trường, đặt cao để không chặn oan học sinh.
 *   Bộ đếm chỉ ghi lại mỗi 10 lượt (trước đây ghi Sheet property ở MỌI lượt
 *   tra → thêm một vòng gọi mạng cho từng lần bấm tra cứu).
 */
function chongSpam(id) {
  const cache = CacheService.getScriptCache();
  if (cache.get('LAN:' + id)) return 'Bạn vừa tra cứu mã này. Vui lòng đợi vài giây rồi thử lại.';
  cache.put('LAN:' + id, '1', TRANH_GIAY);

  const props = PropertiesService.getScriptProperties();
  const homNay = Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'yyyyMMdd');
  const phan = String(props.getProperty('DEM_LUOT') || '').split(':');
  let so = (phan[0] === homNay) ? (Number(phan[1]) || 0) : 0;
  so++;
  if (so > GIOI_HAN_NGAY) return 'Hệ thống đã đạt giới hạn tra cứu trong ngày. Vui lòng thử lại vào ngày mai.';
  if (so === 1 || so % 10 === 0) props.setProperty('DEM_LUOT', homNay + ':' + so);
  return '';
}

/** Tăng "thế hệ" bộ đệm → mọi kết quả tra cứu cũ mất hiệu lực ngay */
function bumpTheHe() {
  const props = PropertiesService.getScriptProperties();
  props.setProperty('CACHE_GEN', String((Number(props.getProperty('CACHE_GEN') || '0') + 1)));
}

/* ========================= CHUẨN HOÁ DỮ LIỆU ========================= */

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
  const hienTai = sh.getRange(1, 1, 1, 4).getValues()[0].map(function (c) { return String(c || '').trim(); });
  let canSua = false;
  for (let i = 0; i < 4; i++) if (hienTai[i] !== HEADER_GVCN[i]) canSua = true;
  // Chỉ ghi khi thật sự sai (trước đây luôn tô đậm + tô màu ở mọi request)
  if (canSua) sh.getRange(1, 1, 1, 4).setValues([HEADER_GVCN]).setFontWeight('bold').setBackground('#dbeafe');
  // Cột số điện thoại để dạng CHỮ: nếu để tự động, Sheets đổi 0979956715
  // thành số 979956715 và mất số 0 đầu.
  datDinhDangChu(sh, [4], Math.max(sh.getLastRow() + 50, 500));
}

function docGvcnChiTiet(ss) {
  if (__GVCN_MAP) return __GVCN_MAP;
  const map = {};
  docSheet(ss, TAB.GVCN).forEach(function (r) {
    const lop = String(r['Lop'] || '').trim();
    if (lop) map[lop] = {
      ten: suaLoiFont(r['GVCN'] || ''),
      email: String(r['Email'] || '').trim(),
      phone: chuanHoaSdt(r['DienThoai']),
    };
  });
  __GVCN_MAP = map;
  return map;
}

/**
 * Ghi một dòng nhật ký.
 *
 *   ghiNhatKy('Tra cứu', 'Học sinh tra cứu điểm', { ma, hoTen, lop })
 *
 * Tham số thứ 3 nhận:
 *   - object { ma, hoTen, lop, soDong, nguoi }
 *   - hoặc một con số (tương thích các chỗ gọi cũ: số dòng đã xử lý)
 *
 * Cột nhật ký: ThoiGian | HanhDong | MaDinhDanh | HoTen | Lop | ChiTiet | Nguoi
 */
function ghiNhatKy(hanhDong, chiTiet, thongTin) {
  try {
    const info = (thongTin && typeof thongTin === 'object') ? thongTin : { soDong: thongTin };
    const ss = moSheet();
    let sh = taoTabVoiHeader(ss, TAB.NHAT_KY, HEADER_NHAT_KY);
    // Tab cũ chỉ có 5 cột → nâng cấp lên bố cục mới trước khi ghi
    if (sh.getLastRow() > 0 && sh.getLastColumn() < HEADER_NHAT_KY.length) {
      nangCapNhatKy(ss);
      sh = ss.getSheetByName(TAB.NHAT_KY) || sh;
    }
    sh.appendRow([
      Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy HH:mm:ss'),
      String(hanhDong || ''),
      String(info.ma || ''),
      suaLoiFont(String(info.hoTen || '')),
      String(info.lop || ''),
      String(chiTiet || ''),
      String(info.nguoi || 'admin'),
    ]);
  } catch (e) {
    console.error('Ghi nhật ký thất bại: ' + e); // nhật ký lỗi không được làm hỏng thao tác chính
  }
}

/**
 * Nâng cấp tab NHAT_KY từ bố cục cũ (5 cột) sang bố cục mới (7 cột),
 * giữ nguyên toàn bộ dòng log đã có.
 */
function nangCapNhatKy(ss) {
  const sh = ss.getSheetByName(TAB.NHAT_KY);
  if (!sh || sh.getLastRow() < 1) return false;
  const lc = Math.max(sh.getLastColumn(), 1);
  const cu = sh.getRange(1, 1, sh.getLastRow(), lc).getValues();
  const header = cu[0].map(tenCotChuan);
  if (header.join('|') === HEADER_NHAT_KY.join('|')) return false;

  const moi = cu.slice(1).map(function (row) {
    const o = {};
    header.forEach(function (h, i) { if (h) o[h] = row[i]; });
    return [
      o['ThoiGian'] || '', o['HanhDong'] || '', o['MaDinhDanh'] || '',
      o['HoTen'] || '', o['Lop'] || '', o['ChiTiet'] || '', o['Nguoi'] || '',
    ];
  });

  sh.clearContents();
  sh.getRange(1, 1, 1, HEADER_NHAT_KY.length).setValues([HEADER_NHAT_KY]).setFontWeight('bold').setBackground('#dbeafe');
  if (moi.length) sh.getRange(2, 1, moi.length, HEADER_NHAT_KY.length).setValues(moi);
  sh.setFrozenRows(1);
  return true;
}

/* ========================= BÁO CÁO TRUY CẬP THEO THÁNG ========================= */

/**
 * Dựng lại tab THONG_KE từ nhật ký: mỗi tháng một dòng gồm
 *   Tháng | Số lượt tra cứu | Số học sinh khác nhau | Số lần đăng nhập admin | Cập nhật lúc
 *
 * Vì sao tính từ NHAT_KY thay vì đếm tăng dần mỗi lượt: mỗi lượt tra cứu mà
 * phải đọc + ghi thêm một ô trong Sheet sẽ làm chậm đúng cái thao tác học sinh
 * chờ đợi. Tính lại từ log thì không tốn gì cho người dùng, và số liệu luôn khớp
 * với nhật ký (kể cả khi có người sửa tay).
 *
 * Kết quả được đệm 5 phút; bấm "Cập nhật báo cáo" để tính lại ngay.
 */
function capNhatBaoCaoThang(ss, boQuaCache) {
  const cache = CacheService.getScriptCache();
  if (!boQuaCache) {
    const da = cache.get('BAOCAO_DATA');
    if (da) { try { return JSON.parse(da); } catch (e) { /* tính lại */ } }
  }

  const log = docSheet(ss, TAB.NHAT_KY);
  const map = {};
  log.forEach(function (r) {
    const t = String(r['ThoiGian'] || '').trim();
    const m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (!m) return;
    const thang = m[3] + '-' + pad2(m[2]);
    if (!map[thang]) map[thang] = { thang: thang, tra: 0, dn: 0, hs: {} };
    const e = map[thang];
    const hd = String(r['HanhDong'] || '').trim();
    if (hd === 'Tra cứu') {
      e.tra++;
      const ma = String(r['MaDinhDanh'] || '').trim();
      if (ma) e.hs[ma] = 1;
    } else if (hd === 'Đăng nhập') {
      e.dn++;
    }
  });

  const ds = Object.keys(map).sort().reverse().map(function (k) {
    const e = map[k];
    return { thang: k, luotTra: e.tra, soHS: Object.keys(e.hs).length, dangNhap: e.dn };
  });

  const sh = taoTabVoiHeader(ss, TAB.THONG_KE, HEADER_THONG_KE);
  const luc = bayGio();
  sh.clearContents();
  sh.getRange(1, 1, 1, HEADER_THONG_KE.length).setValues([HEADER_THONG_KE])
    .setFontWeight('bold').setBackground('#dbeafe');
  sh.setFrozenRows(1);
  if (ds.length) {
    const rows = ds.map(function (x) { return [x.thang, x.luotTra, x.soHS, x.dangNhap, luc]; });
    sh.getRange(2, 1, rows.length, HEADER_THONG_KE.length).setValues(rows);
  }

  try { cache.put('BAOCAO_DATA', JSON.stringify(ds), 300); } catch (e) {}
  return ds;
}

/* ========================= THÔNG BÁO EMAIL ========================= */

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
    '\n\nVui lòng kiểm tra và thông báo cho học sinh.\n';
  try {
    if (emails.length === 1) MailApp.sendEmail(emails[0], subject, body);
    else MailApp.sendEmail(emails[0], subject, body, { bcc: emails.slice(1).join(',') });
  } catch (e) { console.error('Gui email that bai: ' + e); }
}

/* ========================= MỞ SHEET ========================= */

/* Kiểm tra/nâng cấp cấu trúc cột chỉ chạy tối đa 1 lần / 30 phút.
   Trước đây việc này chạy ở MỌI request → mỗi thao tác admin phải chờ
   thêm vài giây ghi/đọc Sheet, đó là nguyên nhân trang quản trị bị chậm. */
const SCHEMA_CO_KEY = 'SCHEMA_OK_V6';
const SCHEMA_CO_GIAY = 1800;

function xoaCoCauTruc() {
  try { CacheService.getScriptCache().remove(SCHEMA_CO_KEY); } catch (e) {}
}

/**
 * Mở Sheet trung tâm. Kết quả được giữ lại trong bộ nhớ của CÙNG một lần chạy:
 * trước đây mỗi hàm gọi moSheet() đều mở lại file (một vòng gọi mạng), và
 * ghiNhatKy() lại mở thêm một lần nữa cho mỗi thao tác.
 */
let __SS = null;
function moSheet() {
  if (__SS) return __SS;
  if (!SHEET_ID || SHEET_ID.indexOf('DAN_SHEET_ID') === 0) {
    throw new Error('Chưa cấu hình SHEET_ID trong Code.gs');
  }
  const ss = SpreadsheetApp.openById(SHEET_ID);
  __SS = ss;
  try {
    const cache = CacheService.getScriptCache();
    if (!cache.get(SCHEMA_CO_KEY)) {
      damBaoCotNamHoc(ss);
      damBaoCotGvcn(ss);
      nangCapNhatKy(ss);      // nâng nhật ký lên bố cục 7 cột (có tên + lớp)
      suaDinhDangCotDiem(ss); // chữa cột điểm bị định dạng ngày (8.8 → 08/08/2026)
      cache.put(SCHEMA_CO_KEY, '1', SCHEMA_CO_GIAY);
    }
  } catch (e) {
    console.error('Kiểm tra cấu trúc cột: ' + e);
  }
  return ss;
}

/* ========================= TIỆN ÍCH ========================= */

/** Bộ so sánh tiếng Việt dùng lại — localeCompare(..., {numeric:true}) tạo collator
 *  mới ở MỖI phép so sánh, sắp xếp vài chục nghìn dòng sẽ chậm bất thường. */
const SAP_XEP_VI = new Intl.Collator('vi', { numeric: true });

/** Bộ đệm trong bộ nhớ cho META và GVCN (mỗi lần chạy chỉ đọc Sheet 1 lần) */
let __META = null;
let __GVCN_MAP = null;

function bayGio() {
  return Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy HH:mm');
}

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

  __META = null;
  __GVCN_MAP = null;
  bumpTheHe();
  const msg = 'Đã chữa ' + tongSua + ' ô lỗi bảng mã — ' + chiTiet.join(' • ');
  ghiNhatKy('Sửa font', msg, tongSua);
  console.log(msg);
  return msg;
}
