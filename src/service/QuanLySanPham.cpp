#include "QuanLySanPham.h"

#include <algorithm>
#include <iostream>

using namespace std;

static void swapSP(SanPham*& a, SanPham*& b) {
    SanPham* t = a;
    a = b;
    b = t;
}

QuanLySanPham::QuanLySanPham(int dungLuongBangBam)
    : bangBamSanPham(dungLuongBangBam) {}

bool QuanLySanPham::themSanPham(SanPham* sp) {
    if (sp == nullptr) return false;

    bool themVaoHash = bangBamSanPham.them(sp->getMaSP(), sp);
    if (!themVaoHash) {
        return false;
    }

    // Dong bo cay Trie de tim kiem theo ca ten va ma san pham
    cayTienToSanPham.chen(sp->getTenSP(), sp->getMaSP(), sp);
    cayTienToSanPham.chen(sp->getMaSP(), sp->getTenSP(), sp);

    // Ho tro tim kiem ma san pham khong phan biet chu hoa/chu thuong (vi du: sp01 va SP01)
    string maThuong = sp->getMaSP();
    for (char& c : maThuong) c = (char)tolower((unsigned char)c);
    if (maThuong != sp->getMaSP()) {
        cayTienToSanPham.chen(maThuong, sp->getTenSP(), sp);
    }

    // Neu la thuc pham (ca ThucPhamThuong va ThucPhamTuoiSong) con ton kho, dua vao MinHeap
    ThucPham* tp = dynamic_cast<ThucPham*>(sp);
    if (tp != nullptr && tp->getSoLuongTonKho() > 0) {
        heapTuoiSong.them(tp);
    }

    return true;
}

bool QuanLySanPham::capNhatSoLuongKho(const string& maSP, int soLuongThayDoi) {
    SanPham* sp = bangBamSanPham.timKiem(maSP);
    if (sp == nullptr) {
        return false;
    }

    int slCu = sp->getSoLuongTonKho();
    int slMoi = slCu + soLuongThayDoi;
    if (slMoi < 0) {
        return false;
    }

    bool ok = sp->CapNhatSoLuongTonKho(slMoi);
    if (ok) {
        ThucPham* tp = dynamic_cast<ThucPham*>(sp);
        if (tp != nullptr) {
            if (slMoi == 0) {
                heapTuoiSong.xoaTheoMa(maSP);
            } else if (slCu == 0 && slMoi > 0) {
                heapTuoiSong.xoaTheoMa(maSP);
                heapTuoiSong.them(tp);
            }
        }
    }
    return ok;
}

bool QuanLySanPham::xoaSanPham(const string& maSP) {
    SanPham* sp = bangBamSanPham.timKiem(maSP);
    if (sp == nullptr) {
        return false;
    }

    // Xoa tren Trie truoc de tranh con tro treo
    cayTienToSanPham.xoa(sp->getTenSP());
    cayTienToSanPham.xoa(sp->getMaSP());
    string maThuong = sp->getMaSP();
    for (char& c : maThuong) c = (char)tolower((unsigned char)c);
    cayTienToSanPham.xoa(maThuong);

    // Neu la thuc pham, xoa khoi MinHeap
    if (dynamic_cast<ThucPham*>(sp) != nullptr) {
        heapTuoiSong.xoaTheoMa(maSP);
    }

    // Xoa va giai phong vung nho tren HashTable
    return bangBamSanPham.xoa(maSP);
}

SanPham* QuanLySanPham::timSanPhamTheoMa(const string& maSP) {
    return bangBamSanPham.timKiem(maSP);
}

vector<SanPham*> QuanLySanPham::timKiemTheoTen(const string& tuKhoa) {
    return cayTienToSanPham.traCuuSanPham(tuKhoa);
}

// QuickSort sap xep theo don gia (thuat toan viet tay tu cai dat)
void QuanLySanPham::quickSortGia(vector<SanPham*>& arr, int low, int high, bool tangDan) {
    if (low >= high) return;

    double pivot = arr[high]->getDonGia();
    int i = low - 1;

    for (int j = low; j < high; ++j) {
        bool thoaMan = tangDan ? (arr[j]->getDonGia() <= pivot)
                               : (arr[j]->getDonGia() >= pivot);
        if (thoaMan) {
            i++;
            swapSP(arr[i], arr[j]);
        }
    }
    swapSP(arr[i + 1], arr[high]);
    int p = i + 1;

    quickSortGia(arr, low, p - 1, tangDan);
    quickSortGia(arr, p + 1, high, tangDan);
}

// QuickSort sap xep theo so luong ton kho
void QuanLySanPham::quickSortTonKho(vector<SanPham*>& arr, int low, int high, bool tangDan) {
    if (low >= high) return;

    int pivot = arr[high]->getSoLuongTonKho();
    int i = low - 1;

    for (int j = low; j < high; ++j) {
        bool thoaMan = tangDan ? (arr[j]->getSoLuongTonKho() <= pivot)
                               : (arr[j]->getSoLuongTonKho() >= pivot);
        if (thoaMan) {
            i++;
            swapSP(arr[i], arr[j]);
        }
    }
    swapSP(arr[i + 1], arr[high]);
    int p = i + 1;

    quickSortTonKho(arr, low, p - 1, tangDan);
    quickSortTonKho(arr, p + 1, high, tangDan);
}

// QuickSort sap xep theo ten san pham (A-Z)
void QuanLySanPham::quickSortTen(vector<SanPham*>& arr, int low, int high) {
    if (low >= high) return;

    string pivot = arr[high]->getTenSP();
    int i = low - 1;

    for (int j = low; j < high; ++j) {
        if (arr[j]->getTenSP() <= pivot) {
            i++;
            swapSP(arr[i], arr[j]);
        }
    }
    swapSP(arr[i + 1], arr[high]);
    int p = i + 1;

    quickSortTen(arr, low, p - 1);
    quickSortTen(arr, p + 1, high);
}

vector<SanPham*> QuanLySanPham::layDanhSachSanPham(int tieuChiSapXep) {
    vector<SanPham*> ds = bangBamSanPham.layTatCaConTro();
    if (ds.empty()) return ds;

    int n = static_cast<int>(ds.size());
    switch (tieuChiSapXep) {
        case 1: // Gia tang dan
            quickSortGia(ds, 0, n - 1, true);
            break;
        case 2: // Gia giam dan
            quickSortGia(ds, 0, n - 1, false);
            break;
        case 3: // Ton kho tang dan
            quickSortTonKho(ds, 0, n - 1, true);
            break;
        case 4: // Ton kho giam dan
            quickSortTonKho(ds, 0, n - 1, false);
            break;
        case 5: // Ten A-Z
            quickSortTen(ds, 0, n - 1);
            break;
        default:
            break;
    }
    return ds;
}

void QuanLySanPham::kiemTraCanhBaoHetHang(int nguong) const {
    vector<SanPham*> tatCa = bangBamSanPham.layTatCaConTro();
    bool coCanhBao = false;

    for (SanPham* sp : tatCa) {
        if (sp != nullptr && sp->KiemTranCanhBaoHetHang(nguong)) {
            if (!coCanhBao) {
                cout << "[CANH BAO HET HANG] Danh sach san pham ton kho <= " << nguong << ":\n";
                coCanhBao = true;
            }
            cout << " - [" << sp->getMaSP() << "] " << sp->getTenSP()
                 << " (Ton kho: " << sp->getSoLuongTonKho() << ")\n";
        }
    }

    if (!coCanhBao) {
        cout << "[THONG TIN] Khong co san pham nao duoi nguong ton kho toi thieu (" << nguong << ").\n";
    }
}

vector<ThucPham*> QuanLySanPham::kiemTraCanhBaoHetHan(int soNgay) const {
    return heapTuoiSong.kiemTraSapHetHan(soNgay);
}

vector<pair<SanPham*, int>> QuanLySanPham::tuDongTieuHuyHangHetHan(time_t thoiDiemHienTai) {
    vector<pair<SanPham*, int>> daTieuHuy;
    if (heapTuoiSong.isEmpty()) return daTieuHuy;

    if (thoiDiemHienTai == 0) {
        thoiDiemHienTai = time(nullptr);
    }

    // Kiem tra nhanh O(1) o dinh MinHeap: neu phan tu gan het han nhat > 5 ngay (nguong tieu huy lon nhat) thi khong co gi can huy
    ThucPham* dinh = heapTuoiSong.layDinh();
    if (dinh != nullptr && dinh->soNgayConLai(thoiDiemHienTai) > 5.0) {
        return daTieuHuy;
    }

    // Thu thap cac san pham cham nguong tieu huy da hinh (ThucPhamThuong <= 5 ngay, ThucPhamTuoiSong <= 0 ngay)
    vector<ThucPham*> canHuy;
    const vector<ThucPham*>& duLieuHeap = heapTuoiSong.getHeapData();
    for (ThucPham* tp : duLieuHeap) {
        if (tp != nullptr && tp->canTieuHuy(thoiDiemHienTai)) {
            canHuy.push_back(tp);
        }
    }

    for (ThucPham* tp : canHuy) {
        int tonCu = tp->getSoLuongTonKho();
        heapTuoiSong.xoaTheoMa(tp->getMaSP());
        if (tonCu > 0) {
            tp->CapNhatSoLuongTonKho(0);
            daTieuHuy.push_back({tp, tonCu});
        }
    }

    return daTieuHuy;
}

vector<ThucPham*> QuanLySanPham::kiemTraCanhBaoSapHetHanDaHinh(time_t thoiDiemHienTai) const {
    vector<ThucPham*> ketQua;
    if (heapTuoiSong.isEmpty()) return ketQua;

    if (thoiDiemHienTai == 0) {
        thoiDiemHienTai = time(nullptr);
    }

    // Kiem tra nhanh O(1) o dinh MinHeap: nguong canh bao lon nhat la 15 ngay
    ThucPham* dinh = heapTuoiSong.layDinh();
    if (dinh != nullptr && dinh->soNgayConLai(thoiDiemHienTai) > 15.0) {
        return ketQua;
    }

    const vector<ThucPham*>& duLieuHeap = heapTuoiSong.getHeapData();
    for (ThucPham* tp : duLieuHeap) {
        if (tp != nullptr && tp->getSoLuongTonKho() > 0 && tp->sapHetHanCanDatThem(thoiDiemHienTai)) {
            ketQua.push_back(tp);
        }
    }

    sort(ketQua.begin(), ketQua.end(), [thoiDiemHienTai](ThucPham* a, ThucPham* b) {
        return a->soNgayConLai(thoiDiemHienTai) < b->soNgayConLai(thoiDiemHienTai);
    });

    return ketQua;
}

bool QuanLySanPham::nhapLoHangMoi(const string& maSP, int soLuongNhap) {
    if (soLuongNhap <= 0) return false;
    SanPham* sp = bangBamSanPham.timKiem(maSP);
    if (sp == nullptr) return false;

    ThucPham* tp = dynamic_cast<ThucPham*>(sp);
    if (tp != nullptr) {
        // Xoa khoi MinHeap truoc khi doi NgaySX de bao toan thu tu Heap
        heapTuoiSong.xoaTheoMa(maSP);
        tp->setNgaySX(time(nullptr));
        tp->CapNhatSoLuongTonKho(tp->getSoLuongTonKho() + soLuongNhap);
        heapTuoiSong.them(tp);
    } else {
        sp->CapNhatSoLuongTonKho(sp->getSoLuongTonKho() + soLuongNhap);
    }
    return true;
}

void QuanLySanPham::hienThiToanBo() const {
    vector<SanPham*> ds = bangBamSanPham.layTatCaConTro();
    cout << "===== DANH SACH SAN PHAM (" << ds.size() << ") =====\n";
    for (SanPham* sp : ds) {
        if (sp != nullptr) {
            cout << "------------------------------------\n";
            sp->show();
            cout << "\n";
        }
    }
}

HashTable& QuanLySanPham::getBangBam() {
    return bangBamSanPham;
}

Trie& QuanLySanPham::getCayTienTo() {
    return cayTienToSanPham;
}

MinHeap& QuanLySanPham::getMinHeap() {
    return heapTuoiSong;
}
