#define WIN32_LEAN_AND_MEAN
#define _WINSOCK_DEPRECATED_NO_WARNINGS
#include <winsock2.h>
#include <ws2tcpip.h>

#include "WebServer.h"
#include "Md5.h"

#include <iostream>
#include <fstream>
#include <sstream>
#include <iomanip>
#include <algorithm>
#include <random>
#include <set>
#include <cstdio>
#include <cmath>

#include "../models/ThucPhamThuong.h"
#include "../models/ThucPhamTuoiSong.h"
#include "../models/CongNghe.h"
#include "../models/DoGiaDung.h"
#include "../service/ThongKeDoanhThu.h"
#include "../service/TinhKhoangCachDiaLy.h"

using namespace std;

static const time_t HAN_3_NGAY = 3LL * 24 * 60 * 60;
static const time_t THOI_HAN_PHIEN = 8LL * 60 * 60;

// -------------------------------------------------------------
// Helpers co ban
// -------------------------------------------------------------
string WebServer::escapeJson(const string& s) {
    ostringstream o;
    for (unsigned char c : s) {
        if (c == '"') o << "\\\"";
        else if (c == '\\') o << "\\\\";
        else if (c == '\b') o << "\\b";
        else if (c == '\f') o << "\\f";
        else if (c == '\n') o << "\\n";
        else if (c == '\r') o << "\\r";
        else if (c == '\t') o << "\\t";
        else if (c < 0x20) {
            o << "\\u" << hex << setfill('0') << setw(4) << (int)c << dec << setfill(' ');
        } else {
            o << (char)c;
        }
    }
    return o.str();
}

string WebServer::loiJson(const string& message) {
    return "{\"success\":false,\"message\":\"" + escapeJson(message) + "\"}";
}

// File du lieu dung '|' lam dau phan cach nen phai bo '|' va xuong dong khoi noi dung nguoi dung nhap.
string WebServer::lamSachTruongFile(const string& s) {
    string r;
    for (char c : s) {
        if (c == '|' || c == '\n' || c == '\r' || c == '\t') r += ' ';
        else r += c;
    }
    size_t a = r.find_first_not_of(' ');
    if (a == string::npos) return "";
    size_t b = r.find_last_not_of(' ');
    return r.substr(a, b - a + 1);
}

string WebServer::urlDecode(const string& in) {
    string out;
    out.reserve(in.size());
    for (size_t i = 0; i < in.size(); ++i) {
        if (in[i] == '%' && i + 2 < in.size()) {
            int value;
            istringstream is(in.substr(i + 1, 2));
            if (is >> hex >> value) {
                out += static_cast<char>(value);
                i += 2;
            } else {
                out += in[i];
            }
        } else if (in[i] == '+') {
            out += ' ';
        } else {
            out += in[i];
        }
    }
    return out;
}

map<string, string> WebServer::parseQueryParams(const string& query) {
    map<string, string> result;
    istringstream ss(query);
    string pair;
    while (getline(ss, pair, '&')) {
        size_t eq = pair.find('=');
        if (eq != string::npos) {
            result[urlDecode(pair.substr(0, eq))] = urlDecode(pair.substr(eq + 1));
        } else if (!pair.empty()) {
            result[urlDecode(pair)] = "";
        }
    }
    return result;
}

// Doc JSON phang (khong long nhau). Hieu dung chuoi co dau \" va \\ ; bo qua mang/doi tuong long.
map<string, string> WebServer::parseSimpleJson(const string& json) {
    map<string, string> res;
    size_t n = json.size();
    size_t i = 0;
    while (i < n) {
        size_t kStart = json.find('"', i);
        if (kStart == string::npos) break;
        string key;
        size_t p = kStart + 1;
        while (p < n && json[p] != '"') {
            if (json[p] == '\\' && p + 1 < n) p++;
            key += json[p];
            p++;
        }
        if (p >= n) break;
        size_t colon = json.find(':', p + 1);
        if (colon == string::npos) break;
        size_t v = json.find_first_not_of(" \t\r\n", colon + 1);
        if (v == string::npos) break;

        string val;
        if (json[v] == '"') {
            p = v + 1;
            while (p < n && json[p] != '"') {
                if (json[p] == '\\' && p + 1 < n) {
                    p++;
                    switch (json[p]) {
                        case 'n': val += '\n'; break;
                        case 't': val += '\t'; break;
                        case 'r': break;
                        case 'u': p += 4; val += '?'; break;
                        default: val += json[p];
                    }
                } else {
                    val += json[p];
                }
                p++;
            }
            i = p + 1;
        } else if (json[v] == '[' || json[v] == '{') {
            int depth = 0;
            bool inStr = false;
            p = v;
            for (; p < n; ++p) {
                char c = json[p];
                if (inStr) {
                    if (c == '\\') p++;
                    else if (c == '"') inStr = false;
                } else if (c == '"') {
                    inStr = true;
                } else if (c == '[' || c == '{') {
                    depth++;
                } else if (c == ']' || c == '}') {
                    depth--;
                    if (depth == 0) { p++; break; }
                }
            }
            i = p;
            continue;
        } else {
            size_t vEnd = json.find_first_of(",}\r\n", v);
            if (vEnd == string::npos) vEnd = n;
            val = json.substr(v, vEnd - v);
            while (!val.empty() && (val.back() == ' ' || val.back() == '\t')) val.pop_back();
            if (val == "null") val = "";
            i = vEnd;
        }
        res[key] = val;
    }
    return res;
}

string WebServer::getMimeType(const string& path) {
    size_t dot = path.rfind('.');
    if (dot == string::npos) return "";
    string ext = path.substr(dot + 1);
    for (char& c : ext) c = (char)tolower((unsigned char)c);

    if (ext == "html" || ext == "htm") return "text/html; charset=utf-8";
    if (ext == "css") return "text/css; charset=utf-8";
    if (ext == "js") return "application/javascript; charset=utf-8";
    if (ext == "json") return "application/json; charset=utf-8";
    if (ext == "svg") return "image/svg+xml";
    if (ext == "png") return "image/png";
    if (ext == "ico") return "image/x-icon";
    if (ext == "ttf") return "font/ttf";
    if (ext == "woff") return "font/woff";
    if (ext == "woff2") return "font/woff2";
    if (ext == "otf") return "font/otf";
    return "";
}

// -------------------------------------------------------------
// Trang thai don hang
// -------------------------------------------------------------
string WebServer::maTrangThai(const string& s) {
    string t;
    for (char c : s) t += (c >= 'A' && c <= 'Z') ? (char)(c + 32) : c;
    static const vector<pair<string, string>> bang = {
        {"cho duyet", "CHO_DUYET"}, {"chờ duyệt", "CHO_DUYET"},
        {"dang cho hang", "DANG_CHO_HANG"}, {"chờ hàng", "DANG_CHO_HANG"},
        {"chờ nhập hàng", "DANG_CHO_HANG"}, {"Đang chờ hàng", "DANG_CHO_HANG"}, {"đang chờ hàng", "DANG_CHO_HANG"},
        {"da duyet", "DA_DUYET"}, {"Đã duyệt", "DA_DUYET"}, {"đã duyệt", "DA_DUYET"},
        {"dang giao", "DANG_GIAO"}, {"Đang giao", "DANG_GIAO"}, {"đang giao", "DANG_GIAO"},
        {"da hoan thanh", "DA_HOAN_THANH"}, {"da giao", "DA_HOAN_THANH"},
        {"Đã giao", "DA_HOAN_THANH"}, {"đã giao", "DA_HOAN_THANH"},
        {"Đã hoàn thành", "DA_HOAN_THANH"}, {"đã hoàn thành", "DA_HOAN_THANH"},
        {"da huy", "DA_HUY"}, {"da huy do qua han", "DA_HUY"},
        {"Đã hủy", "DA_HUY"}, {"đã hủy", "DA_HUY"}, {"Đã huỷ", "DA_HUY"}, {"đã huỷ", "DA_HUY"},
        {"Đã hủy do quá hạn", "DA_HUY"}};
    for (const auto& kv : bang) {
        if (t == kv.first) return kv.second;
    }
    return "KHAC";
}

string WebServer::chuoiNoiBo(const string& ma) {
    if (ma == "CHO_DUYET") return "Cho Duyet";
    if (ma == "DANG_CHO_HANG") return "Dang Cho Hang";
    if (ma == "DA_DUYET") return "Da Duyet";
    if (ma == "DANG_GIAO") return "Dang Giao";
    if (ma == "DA_HOAN_THANH") return "Da Hoan Thanh";
    if (ma == "DA_HUY") return "Da Huy";
    return "Cho Duyet";
}

string WebServer::nhanTrangThai(const string& ma) {
    if (ma == "CHO_DUYET") return "Chờ duyệt";
    if (ma == "DANG_CHO_HANG") return "Chờ hàng";
    if (ma == "DA_DUYET") return "Đã duyệt";
    if (ma == "DANG_GIAO") return "Đang giao";
    if (ma == "DA_HOAN_THANH") return "Đã hoàn thành";
    if (ma == "DA_HUY") return "Đã hủy";
    return "Không xác định";
}

bool WebServer::laTrangThaiKetThuc(const string& ma) {
    return ma == "DA_HOAN_THANH" || ma == "DA_HUY";
}

// Tuong tu DonHang::daQuaHan5Phut nhung cho moc 3 ngay (README: don qua han 3 ngay)
bool WebServer::daQuaHan3Ngay(time_t moc, time_t bayGio) {
    return (bayGio - moc) >= HAN_3_NGAY;
}

string WebServer::ngayGioHienThi(time_t t) {
    char buf[32];
    tm* tmv = localtime(&t);
    if (!tmv) return "";
    strftime(buf, sizeof(buf), "%d/%m/%Y %H:%M", tmv);
    return buf;
}

string WebServer::ngayIso(time_t t) {
    char buf[16];
    tm* tmv = localtime(&t);
    if (!tmv) return "";
    strftime(buf, sizeof(buf), "%Y-%m-%d", tmv);
    return buf;
}

// -------------------------------------------------------------
// Constructor & Destructor
// -------------------------------------------------------------
WebServer::WebServer(int port, const string& webRoot, const string& dataDir)
    : port(port), webRoot(webRoot), dataDir(dataDir), isRunning(false),
      fileManager(dataDir) {
}

WebServer::~WebServer() {
    stop();
    luuDuLieuHeThong();
    qlTaiKhoan.clear();
    qlKhoNCC.clear();
}

// -------------------------------------------------------------
// Nap va luu du lieu chuan tu data/*.txt
// -------------------------------------------------------------
void WebServer::napDuLieuHeThong() {
    cout << "[WebServer] Dang nap du lieu tu thu muc: " << dataDir << " ..." << endl;

    vector<SanPham*> dsSP = fileManager.docSanPham();
    for (SanPham* sp : dsSP) {
        if (!qlSanPham.themSanPham(sp)) delete sp;
    }
    cout << "  - Da nap " << dsSP.size() << " san pham." << endl;

    qlKhoNCC.napKho(fileManager.docKhoHang());
    cout << "  - Da nap " << qlKhoNCC.soLuongKho() << " kho hang." << endl;

    qlKhoNCC.napNCC(fileManager.docNhaCungCap());
    cout << "  - Da nap " << qlKhoNCC.soLuongNCC() << " nha cung cap." << endl;

    qlTaiKhoan.napTuFile(fileManager.docTaiKhoan());
    cout << "  - Da nap " << qlTaiKhoan.soLuongTaiKhoan() << " tai khoan (dong bo vao cay Trie)." << endl;

    qlDoanhThu.napDuLieu(fileManager.docDoanhThu());
    cout << "  - Da nap " << qlDoanhThu.soNgayCoDoanhThu() << " ban ghi doanh thu." << endl;

    vector<DonHang> dsDH = fileManager.docDonHang();
    vector<ChiTietDonHang> dsCTDH = fileManager.docChiTietDonHang();
    for (const DonHang& dh : dsDH) {
        vector<ChiTietDonHang> ctdhCuaDon;
        for (const ChiTietDonHang& ct : dsCTDH) {
            if (ct.getMaDonHang() == dh.getMaDonHang()) {
                ctdhCuaDon.push_back(ct);
            }
        }
        DonHang* dhPtr = new DonHang(dh);
        // File co the ghi trang thai co dau; QuanLyDonHang so sanh theo chuoi noi bo khong dau.
        string ma = maTrangThai(dh.getTrangThaiDonHang());
        if (ma != "KHAC") dhPtr->setTrangThaiDonHang(chuoiNoiBo(ma));
        qlDonHang.themDonHangCoSan(dhPtr, ctdhCuaDon);
    }
    cout << "  - Da nap " << dsDH.size() << " don hang." << endl;

    napDanhGia();
    napGiaoHang();
    if (TinhKhoangCachDiaLy::napTuFile(dataDir + "/cities.txt")) {
        cout << "  - Da nap " << TinhKhoangCachDiaLy::danhSachThanhPho().size() << " toa do tinh/thanh tu cities.txt." << endl;
    }
    duDoanXuHuong.setDataDir(dataDir);
    duDoanXuHuong.ganDependencies(&qlDonHang, &qlTaiKhoan.getDanhSachTaiKhoan(), &qlSanPham);
    duDoanXuHuong.dongBoDanhGia(danhSachDanhGia);
    duDoanXuHuong.huanLuyen();

    // Quet MinHeap ngay khi khoi dong: tu dong tieu huy cac lo thuc pham da cham nguong han dung
    if (kiemTraVaTieuHuyHangHetHan()) {
        luuDuLieuHeThong();
    }
    cout << "[WebServer] Nap du lieu hoan tat!" << endl;
}

void WebServer::luuDuLieuHeThong() {
    fileManager.ghiSanPham(qlSanPham.layDanhSachSanPham(0));
    fileManager.ghiKhoHang(qlKhoNCC.xuatDanhSachKho());
    fileManager.ghiNhaCungCap(qlKhoNCC.xuatDanhSachNCC());
    fileManager.ghiTaiKhoan(qlTaiKhoan.getDanhSachTaiKhoan());
    fileManager.ghiDoanhThu(qlDoanhThu.getDanhSach());

    const vector<DonHang*>& dsDH = qlDonHang.getDanhSachDonHang();
    vector<DonHang> dsDHLuu;
    for (DonHang* dh : dsDH) {
        if (!dh) continue;
        DonHang ban = *dh;
        string ma = maTrangThai(ban.getTrangThaiDonHang());
        if (ma != "KHAC") ban.setTrangThaiDonHang(nhanTrangThai(ma));
        dsDHLuu.push_back(ban);
    }
    fileManager.ghiDonHang(dsDHLuu);
    fileManager.ghiChiTietDonHang(qlDonHang.getDanhSachCTDH());
    luuDanhGia();
    luuGiaoHang();
}

// danhgia.txt: maDanhGia|maDonHang|maNguoiDung|soSao|noiDung|thoiGian|laKhieuNai (doc/ghi qua FileManager)
void WebServer::napDanhGia() {
    danhSachDanhGia = fileManager.docDanhGia();
}

void WebServer::luuDanhGia() {
    fileManager.ghiDanhGia(danhSachDanhGia);
}

// giaohang.txt: maDonHang|thoiGianChuyenSangDangGiao
void WebServer::napGiaoHang() {
    thoiGianGiaoHang.clear();
    ifstream f(dataDir + "/giaohang.txt");
    if (!f.is_open()) return;
    string dong;
    while (getline(f, dong)) {
        if (!dong.empty() && dong.back() == '\r') dong.pop_back();
        size_t bar = dong.find('|');
        if (bar == string::npos) continue;
        try {
            thoiGianGiaoHang[dong.substr(0, bar)] = (time_t)stoll(dong.substr(bar + 1));
        } catch (...) {}
    }
}

void WebServer::luuGiaoHang() {
    string tam = dataDir + "/giaohang.txt.tmp";
    {
        ofstream f(tam, ios::trunc);
        if (!f.is_open()) return;
        for (const auto& kv : thoiGianGiaoHang) f << kv.first << "|" << (long long)kv.second << "\n";
    }
    remove((dataDir + "/giaohang.txt").c_str());
    rename(tam.c_str(), (dataDir + "/giaohang.txt").c_str());
}

// -------------------------------------------------------------
// Xac thuc
// -------------------------------------------------------------
string WebServer::taoToken() {
    static mt19937_64 rng((uint64_t)random_device{}() ^ (uint64_t)time(nullptr));
    static const char* digits = "0123456789abcdef";
    string tok;
    for (int i = 0; i < 4; ++i) {
        uint64_t v = rng();
        for (int b = 0; b < 16; ++b) {
            tok += digits[v & 0xf];
            v >>= 4;
        }
    }
    return tok;
}

bool WebServer::xacThuc(const map<string, string>& headers, PhienDangNhap& phien) {
    auto it = headers.find("authorization");
    if (it == headers.end()) return false;
    const string& h = it->second;
    const string prefix = "Bearer ";
    if (h.compare(0, prefix.size(), prefix) != 0) return false;
    string token = h.substr(prefix.size());

    time_t now = time(nullptr);
    // Don phien het han
    for (auto i = phienDangNhap.begin(); i != phienDangNhap.end();) {
        if (i->second.hetHan < now) i = phienDangNhap.erase(i);
        else ++i;
    }
    auto p = phienDangNhap.find(token);
    if (p == phienDangNhap.end()) return false;
    p->second.hetHan = now + THOI_HAN_PHIEN;
    phien = p->second;
    return true;
}

TaiKhoan* WebServer::timTaiKhoanTheoId(const string& id) const {
    return qlTaiKhoan.timTheoId(id);
}

// -------------------------------------------------------------
// Core HTTP Socket Server (Windows Winsock2)
// -------------------------------------------------------------
void WebServer::start() {
    napDuLieuHeThong();

    WSADATA wsaData;
    if (WSAStartup(MAKEWORD(2, 2), &wsaData) != 0) {
        cerr << "[WebServer Error] Khong the khoi tao Winsock." << endl;
        return;
    }

    SOCKET serverSocket = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (serverSocket == INVALID_SOCKET) {
        cerr << "[WebServer Error] Khong the tao socket." << endl;
        WSACleanup();
        return;
    }

    int opt = 1;
    setsockopt(serverSocket, SOL_SOCKET, SO_REUSEADDR, (const char*)&opt, sizeof(opt));

    sockaddr_in serverAddr;
    serverAddr.sin_family = AF_INET;
    serverAddr.sin_addr.s_addr = INADDR_ANY;
    serverAddr.sin_port = htons(port);

    if (::bind(serverSocket, (sockaddr*)&serverAddr, sizeof(serverAddr)) == SOCKET_ERROR) {
        cerr << "[WebServer Error] Bind socket that bai tai port " << port << endl;
        closesocket(serverSocket);
        WSACleanup();
        return;
    }

    if (listen(serverSocket, SOMAXCONN) == SOCKET_ERROR) {
        cerr << "[WebServer Error] Listen that bai tren port " << port << endl;
        closesocket(serverSocket);
        WSACleanup();
        return;
    }

    isRunning = true;
    cout << "==========================================================" << endl;
    cout << "   MeoLogi C++ WebServer dang chay tai: http://localhost:" << port << endl;
    cout << "   Web root: " << webRoot << " | Data root: " << dataDir << endl;
    cout << "==========================================================" << endl;

    while (isRunning) {
        sockaddr_in clientAddr;
        int clientLen = sizeof(clientAddr);
        SOCKET clientSocket = accept(serverSocket, (sockaddr*)&clientAddr, &clientLen);

        if (clientSocket == INVALID_SOCKET) {
            if (!isRunning) break;
            continue;
        }

        thread([this, clientSocket]() {
            this->handleClient((uintptr_t)clientSocket);
        }).detach();
    }

    closesocket(serverSocket);
    WSACleanup();
}

void WebServer::stop() {
    isRunning = false;
}

static const char* tenTrangThaiHttp(int code) {
    switch (code) {
        case 200: return "OK";
        case 204: return "No Content";
        case 400: return "Bad Request";
        case 401: return "Unauthorized";
        case 403: return "Forbidden";
        case 404: return "Not Found";
        case 413: return "Payload Too Large";
        default: return "Internal Server Error";
    }
}

static void guiPhanHoi(SOCKET s, int status, const string& contentType, const string& body, bool khongLuuDem) {
    ostringstream response;
    response << "HTTP/1.1 " << status << " " << tenTrangThaiHttp(status) << "\r\n"
             << "Content-Type: " << contentType << "\r\n"
             << "Content-Length: " << body.size() << "\r\n"
             << "Access-Control-Allow-Origin: *\r\n"
             << "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
             << "Access-Control-Allow-Headers: Content-Type, Authorization\r\n"
             << "X-Content-Type-Options: nosniff\r\n";
    if (khongLuuDem) response << "Cache-Control: no-store\r\n";
    response << "Connection: close\r\n\r\n";
    string head = response.str();
    send(s, head.c_str(), (int)head.size(), 0);
    size_t sent = 0;
    while (sent < body.size()) {
        int n = send(s, body.c_str() + sent, (int)min<size_t>(body.size() - sent, 65536), 0);
        if (n <= 0) break;
        sent += n;
    }
}

void WebServer::handleClient(uintptr_t clientSockVal) {
    SOCKET clientSocket = (SOCKET)clientSockVal;
    DWORD timeoutMs = 5000;
    setsockopt(clientSocket, SOL_SOCKET, SO_RCVTIMEO, (const char*)&timeoutMs, sizeof(timeoutMs));

    const size_t MAX_REQUEST = 2 * 1024 * 1024;
    string request;
    char buffer[4096];
    size_t headerEnd = string::npos;
    while (request.size() < MAX_REQUEST) {
        int n = recv(clientSocket, buffer, sizeof(buffer), 0);
        if (n <= 0) break;
        request.append(buffer, n);
        headerEnd = request.find("\r\n\r\n");
        if (headerEnd != string::npos) break;
    }
    if (headerEnd == string::npos) {
        closesocket(clientSocket);
        return;
    }

    istringstream hs(request.substr(0, headerEnd));
    string requestLine;
    getline(hs, requestLine);
    if (!requestLine.empty() && requestLine.back() == '\r') requestLine.pop_back();
    istringstream rl(requestLine);
    string method, fullPath, version;
    rl >> method >> fullPath >> version;

    map<string, string> headers;
    string line;
    while (getline(hs, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        size_t colon = line.find(':');
        if (colon == string::npos) continue;
        string key = line.substr(0, colon);
        for (char& c : key) c = (char)tolower((unsigned char)c);
        size_t vs = line.find_first_not_of(" \t", colon + 1);
        headers[key] = (vs == string::npos) ? "" : line.substr(vs);
    }

    size_t contentLength = 0;
    if (headers.count("content-length")) {
        try { contentLength = (size_t)stoull(headers["content-length"]); } catch (...) {}
    }
    if (contentLength > MAX_REQUEST) {
        guiPhanHoi(clientSocket, 413, "application/json; charset=utf-8", loiJson("Dữ liệu gửi lên quá lớn."), true);
        closesocket(clientSocket);
        return;
    }

    string body = request.substr(headerEnd + 4);
    while (body.size() < contentLength) {
        int n = recv(clientSocket, buffer, sizeof(buffer), 0);
        if (n <= 0) break;
        body.append(buffer, n);
    }
    if (body.size() > contentLength) body.resize(contentLength);

    if (method == "OPTIONS") {
        guiPhanHoi(clientSocket, 204, "text/plain", "", true);
        closesocket(clientSocket);
        return;
    }

    string path = fullPath;
    string query;
    size_t qPos = fullPath.find('?');
    if (qPos != string::npos) {
        path = fullPath.substr(0, qPos);
        query = fullPath.substr(qPos + 1);
    }

    int status = 200;
    string responseBody;
    string contentType = "application/json; charset=utf-8";
    try {
        routeRequest(method, path, query, body, headers, status, responseBody, contentType);
    } catch (const exception& e) {
        status = 500;
        contentType = "application/json; charset=utf-8";
        responseBody = loiJson(string("Lỗi máy chủ: ") + e.what());
    }

    guiPhanHoi(clientSocket, status, contentType, responseBody, path.rfind("/api/", 0) == 0);
    closesocket(clientSocket);
}

// -------------------------------------------------------------
// File tinh: chi phuc vu trong web/, chan ".." de khong doc duoc data/ hay ma nguon
// -------------------------------------------------------------
bool WebServer::phucVuFileTinh(const string& path, int& status, string& responseBody, string& contentType) {
    string rel = urlDecode(path);
    if (rel.empty() || rel == "/") rel = "/index.html";
    if (rel.find("..") != string::npos || rel.find('\\') != string::npos ||
        rel.find(':') != string::npos || rel.find('\0') != string::npos) {
        status = 403;
        contentType = "text/plain; charset=utf-8";
        responseBody = "403 Forbidden";
        return true;
    }
    string mime = getMimeType(rel);
    if (mime.empty()) {
        status = 404;
        contentType = "text/plain; charset=utf-8";
        responseBody = "404 Not Found";
        return true;
    }
    ifstream file(webRoot + rel, ios::binary);
    if (!file.is_open()) {
        status = 404;
        contentType = "text/plain; charset=utf-8";
        responseBody = "404 Not Found";
        return true;
    }
    ostringstream buf;
    buf << file.rdbuf();
    responseBody = buf.str();
    contentType = mime;
    return true;
}

// -------------------------------------------------------------
// Router chinh
// -------------------------------------------------------------
void WebServer::routeRequest(const string& method, const string& path, const string& query,
                             const string& body, const map<string, string>& headers,
                             int& status, string& responseBody, string& contentType) {
    status = 200;

    if (path.rfind("/api/", 0) != 0) {
        phucVuFileTinh(path, status, responseBody, contentType);
        return;
    }

    lock_guard<mutex> lock(dataMutex);
    kiemTraDonQuaHan();
    auto q = parseQueryParams(query);
    const bool laGet = (method == "GET");
    const bool laPost = (method == "POST");

    // ---- Khong can dang nhap ----
    if (path == "/api/login" && laPost) { responseBody = apiLogin(body); return; }
    if (path == "/api/register" && laPost) { responseBody = apiRegister(body); return; }
    if (path == "/api/check-username" && laGet) { responseBody = apiCheckUsername(q); return; }
    if (path == "/api/products" && laGet) { responseBody = apiGetProducts(q); return; }
    if (path == "/api/products/search" && laGet) { responseBody = apiSearchProducts(q); return; }
    if (path == "/api/products/autocomplete" && laGet) { responseBody = apiAutocompleteProducts(q); return; }
    if (path == "/api/products/detail" && laGet) { responseBody = apiGetProductDetail(q); return; }
    if (path == "/api/shipping/estimate" && laPost) { responseBody = apiEstimateShipping(body); return; }

    // ---- Can dang nhap ----
    PhienDangNhap phien;
    if (!xacThuc(headers, phien)) {
        status = 401;
        responseBody = loiJson("Vui lòng đăng nhập để tiếp tục.");
        return;
    }
    const bool laAdmin = (phien.vaiTro == "ADMIN");

    if (path == "/api/logout" && laPost) { responseBody = apiLogout(headers); return; }
    if (path == "/api/me" && laGet) {
        TaiKhoan* tk = timTaiKhoanTheoId(phien.idNguoiDung);
        if (!tk) { status = 401; responseBody = loiJson("Phiên đăng nhập không còn hợp lệ."); return; }
        NguoiDung* nd = dynamic_cast<NguoiDung*>(tk);
        ostringstream j;
        j << "{\"success\":true,\"user\":{\"id\":\"" << tk->getId() << "\",\"username\":\"" << escapeJson(tk->getUsername())
          << "\",\"role\":\"" << tk->getVaiTro() << "\",\"hoTen\":\"" << escapeJson(nd ? nd->getHoTen() : tk->getUsername())
          << "\",\"soDienThoai\":\"" << escapeJson(nd ? nd->getSoDienThoai() : "")
          << "\",\"diaChi\":\"" << escapeJson(nd ? nd->getDiaChi() : "") << "\"}}";
        responseBody = j.str();
        return;
    }

    // ---- Khach hang (admin cung xem duoc danh sach / tra cuu / huy don) ----
    if (path == "/api/orders" && laGet) { responseBody = apiGetOrders(phien); return; }
    if (path == "/api/orders/lookup" && laGet) { responseBody = apiLookupOrder(q, phien, status); return; }
    if (path == "/api/orders/cancel" && laPost) { responseBody = apiCancelOrder(body, phien); return; }
    if (path == "/api/customer/forecast" && laGet) { responseBody = apiCustomerGetForecast(q, phien); return; }

    if (path.rfind("/api/orders", 0) == 0 && laPost) {
        if (laAdmin) {
            status = 403;
            responseBody = loiJson("Chức năng này dành cho tài khoản khách hàng.");
            return;
        }
        if (path == "/api/orders") { responseBody = apiCreateOrder(body, phien); return; }
        if (path == "/api/orders/confirm") { responseBody = apiConfirmReceived(body, phien); return; }
        if (path == "/api/orders/complain") { responseBody = apiComplainOrder(body, phien); return; }
        if (path == "/api/orders/review") { responseBody = apiReviewOrder(body, phien); return; }
    }

    // ---- Quan tri ----
    if (path.rfind("/api/admin/", 0) == 0) {
        if (!laAdmin) {
            status = 403;
            responseBody = loiJson("Bạn không có quyền quản trị.");
            return;
        }
        if (path == "/api/admin/predictions" && laGet) { responseBody = apiAdminGetPredictions(q); return; }
        if (path == "/api/admin/predictions/retrain" && laPost) { responseBody = apiAdminRetrainPredictions(); return; }
        if (path == "/api/admin/orders/queue" && laGet) { responseBody = apiGetOrderQueue(); return; }
        if (path == "/api/admin/orders/pending" && laGet) { responseBody = apiGetPendingOrders(); return; }
        if (path == "/api/admin/orders/overdue" && laGet) { responseBody = apiGetOverdueOrders(); return; }
        if (path == "/api/admin/orders/approve" && laPost) { responseBody = apiApproveOrder(); return; }
        if (path == "/api/admin/orders/ship" && laPost) { responseBody = apiShipOrder(body); return; }
        if (path == "/api/admin/orders/cancel" && laPost) { responseBody = apiCancelOrder(body, phien); return; }
        if (path == "/api/admin/orders/resolve-complaint" && laPost) { responseBody = apiResolveComplaint(body); return; }
        if (path == "/api/admin/reviews" && laGet) { responseBody = apiGetReviews(); return; }
        if (path == "/api/admin/warehouse/alerts" && laGet) { responseBody = apiGetWarehouseAlerts(); return; }
        if (path == "/api/admin/warehouses" && laGet) { responseBody = apiGetWarehouses(); return; }
        if (path == "/api/admin/warehouses/save" && laPost) { responseBody = apiSaveWarehouse(body); return; }
        if (path == "/api/admin/warehouses/delete" && laPost) { responseBody = apiDeleteWarehouse(body); return; }
        if (path == "/api/admin/suppliers" && laGet) { responseBody = apiGetSuppliers(); return; }
        if (path == "/api/admin/suppliers/save" && laPost) { responseBody = apiSaveSupplier(body); return; }
        if (path == "/api/admin/suppliers/delete" && laPost) { responseBody = apiDeleteSupplier(body); return; }
        if (path == "/api/admin/revenues" && laGet) { responseBody = apiGetRevenues(q); return; }
        if (path == "/api/admin/products" && laGet) { responseBody = apiAdminGetProducts(q); return; }
        if (path == "/api/admin/products/add" && laPost) { responseBody = apiAddProduct(body); return; }
        if (path == "/api/admin/products/update" && laPost) { responseBody = apiUpdateProduct(body); return; }
        if (path == "/api/admin/products/delete" && laPost) { responseBody = apiDeleteProduct(body); return; }
        if (path == "/api/admin/products/stock" && laPost) { responseBody = apiUpdateStock(body); return; }
        if (path == "/api/admin/products/restock-batch" && laPost) { responseBody = apiRestockBatch(body); return; }
        if (path == "/api/admin/users" && laGet) { responseBody = apiGetUsers(); return; }
        if (path == "/api/admin/users/save" && laPost) { responseBody = apiSaveUser(body, phien); return; }
        if (path == "/api/admin/users/delete" && laPost) { responseBody = apiDeleteUser(body, phien); return; }
        if (path == "/api/admin/users/password" && laPost) { responseBody = apiResetPassword(body); return; }
    }

    status = 404;
    responseBody = loiJson("Không tìm thấy chức năng yêu cầu.");
}

// -------------------------------------------------------------
// Nghiep vu bo sung tren don hang (uy quyen qua tang Service)
// -------------------------------------------------------------
double WebServer::tongTienDon(const string& maDH) const {
    double tong = 0;
    for (const ChiTietDonHang& ct : qlDonHang.getDanhSachCTDH()) {
        if (ct.getMaDonHang() == maDH) tong += ct.getThanhTien();
    }
    return tong;
}

UocTinhVanChuyen WebServer::uocTinhVanChuyenDon(const DonHang* dh) const {
    return QuanLyVanChuyen::uocTinhChoDonHang(
        dh,
        qlDonHang.getDanhSachCTDH(),
        const_cast<QuanLySanPham&>(qlSanPham),
        qlKhoNCC
    );
}

double WebServer::tongTienDonCoShip(const DonHang* dh) const {
    if (!dh) return 0.0;
    return tongTienDon(dh->getMaDonHang()) + uocTinhVanChuyenDon(dh).phiVanChuyen;
}

// Moc tinh han: don dang giao tinh tu luc giao, cac don khac tinh tu luc dat
time_t WebServer::mocTinhHan(const DonHang* dh) const {
    if (maTrangThai(dh->getTrangThaiDonHang()) == "DANG_GIAO") {
        auto it = thoiGianGiaoHang.find(dh->getMaDonHang());
        if (it != thoiGianGiaoHang.end() && it->second > 0) return it->second;
    }
    return dh->getThoiGianTao();
}

// Thoi gian giao du kien: uy quyen tinh theo vung/khoang cach qua QuanLyVanChuyen
time_t WebServer::thoiGianGiaoDuKien(const DonHang* dh) const {
    return mocTinhHan(dh) + uocTinhVanChuyenDon(dh).soGiayGiaoDuKien;
}

// Han chot khach phan hoi / danh gia: 3 ngay sau thoi gian giao du kien
time_t WebServer::hanChotPhanHoi(const DonHang* dh) const {
    return thoiGianGiaoDuKien(dh) + 3LL * 86400;
}

// Qua han 3 ngay so voi thoi gian giao du kien (tuong duong VanChuyen::daQuaHan3Ngay)
bool WebServer::daQuaHan3NgaySoVoiGiaoDuKien(const DonHang* dh, time_t bayGio) const {
    return bayGio >= hanChotPhanHoi(dh);
}

const DanhGiaDonHang* WebServer::timDanhGia(const string& maDH) const {
    for (const DanhGiaDonHang& dg : danhSachDanhGia) {
        if (dg.getMaDonHang() == maDH) return &dg;
    }
    return nullptr;
}

bool WebServer::coKhieuNaiDangMo(const string& maDH) const {
    const DanhGiaDonHang* dg = timDanhGia(maDH);
    return dg && dg->isKhieuNai();
}

void WebServer::ghiNhanDoanhThu(const DonHang* dh) {
    string ngay = ngayIso(time(nullptr));
    double tong = tongTienDonCoShip(dh);
    qlDoanhThu.ghiNhanDonHang(ngay, tong);
}

bool WebServer::kiemTraVaTieuHuyHangHetHan() {
    time_t now = time(nullptr);
    vector<pair<SanPham*, int>> daTieuHuy = qlSanPham.tuDongTieuHuyHangHetHan(now);
    if (daTieuHuy.empty()) return false;

    for (const auto& item : daTieuHuy) {
        SanPham* sp = item.first;
        int slHuy = item.second;
        if (!sp) continue;

        ThucPham* tp = dynamic_cast<ThucPham*>(sp);
        int conLai = tp ? static_cast<int>(floor(tp->soNgayConLai(now))) : 0;

        NhatKyTieuHuy nk;
        nk.maSP = sp->getMaSP();
        nk.tenSP = sp->getTenSP();
        nk.loaiSP = sp->getLoaiSP();
        nk.soLuongTieuHuy = slHuy;
        nk.conLaiNgay = conLai;
        nk.nguongTieuHuy = sp->nguongTieuHuyNgay();
        nk.thoiGian = now;

        // Cap nhat neu da co trong nhat ky phien, nguoc lai them moi
        bool capNhat = false;
        for (auto& cu : nhatKyTieuHuy) {
            if (cu.maSP == nk.maSP) {
                cu.soLuongTieuHuy += nk.soLuongTieuHuy;
                cu.conLaiNgay = nk.conLaiNgay;
                cu.thoiGian = nk.thoiGian;
                capNhat = true;
                break;
            }
        }
        if (!capNhat) {
            nhatKyTieuHuy.push_back(nk);
        }

        cout << "[AUTO-DISPOSE] Da tu dong tieu huy " << slHuy << " SP [" << nk.maSP << "] "
             << nk.tenSP << " (con " << conLai << " ngay <= nguong " << nk.nguongTieuHuy << " ngay)." << endl;
    }
    return true;
}

// 1) Quet MinHeap tu dong tieu huy cac lo thuc pham cham nguong han dung
// 2) Don "Cho duyet" qua 5 phut: neu du ton kho -> tu dong duyet va chuyen "Dang giao" (thieu kho -> Pending List, khong bao loi)
// 3) Don "Dang giao" qua 3 ngay so voi thoi gian giao du kien ma khach khong phan hoi (va khong khieu nai) -> tu dong "Da hoan thanh"
void WebServer::kiemTraDonQuaHan() {
    time_t now = time(nullptr);
    bool coThayDoi = kiemTraVaTieuHuyHangHetHan();

    vector<DonHang*> tuDongDuyet = qlDonHang.tuDongDuyetDonQuaHan5Phut(qlSanPham, now, coThayDoi);
    for (DonHang* dh : tuDongDuyet) {
        if (!dh) continue;
        dh->setTrangThaiDonHang(chuoiNoiBo("DANG_GIAO"));
        thoiGianGiaoHang[dh->getMaDonHang()] = now;
    }

    for (DonHang* dh : qlDonHang.getDanhSachDonHang()) {
        if (!dh) continue;
        if (maTrangThai(dh->getTrangThaiDonHang()) != "DANG_GIAO") continue;
        if (!daQuaHan3NgaySoVoiGiaoDuKien(dh, now)) continue;
        if (coKhieuNaiDangMo(dh->getMaDonHang())) continue;
        dh->setTrangThaiDonHang(chuoiNoiBo("DA_HOAN_THANH"));
        ghiNhanDoanhThu(dh);
        coThayDoi = true;
    }
    if (coThayDoi) luuDuLieuHeThong();
}

void WebServer::thuHoiDonPending() {
    vector<DonHang*> ds = qlDonHang.getHangDoi().layTatCaDonPending();
    for (DonHang* dh : ds) {
        if (dh && maTrangThai(dh->getTrangThaiDonHang()) == "DANG_CHO_HANG") {
            qlDonHang.phucHoiDonPending(dh->getMaDonHang(), qlSanPham);
        }
    }
}

// -------------------------------------------------------------
// JSON
// -------------------------------------------------------------
string WebServer::sanPhamJson(SanPham* sp) const {
    ostringstream json;
    json << "{"
         << "\"maSP\":\"" << escapeJson(sp->getMaSP()) << "\","
         << "\"tenSP\":\"" << escapeJson(sp->getTenSP()) << "\","
         << "\"danhMuc\":\"" << escapeJson(sp->getDanhMuc()) << "\","
         << "\"donGia\":" << fixed << setprecision(0) << sp->getDonGia() << ","
         << "\"soLuongTonKho\":" << sp->getSoLuongTonKho() << ","
         << "\"loaiSP\":\"" << escapeJson(sp->getLoaiSP()) << "\","
         << "\"maNCC\":\"" << escapeJson(sp->getMaNCC()) << "\","
         << "\"canTieuHuy\":" << (sp->canTieuHuy() ? "true" : "false") << ","
         << "\"sapHetHan\":" << (sp->sapHetHanCanDatThem() ? "true" : "false") << ","
         << "\"daHetHan\":" << (sp->daHetHan() ? "true" : "false") << ","
         << "\"nguongCanhBao\":" << sp->nguongCanhBaoNgay() << ","
         << "\"nguongTieuHuy\":" << sp->nguongTieuHuyNgay();

    if (ThucPhamThuong* tp = dynamic_cast<ThucPhamThuong*>(sp)) {
        json << ",\"hanSuDung\":" << tp->getHanDung()
             << ",\"conLaiNgay\":" << static_cast<int>(floor(tp->soNgayConLai()))
             << ",\"quyCachDongGoi\":\"" << escapeJson(tp->getQuyCachDongGoi()) << "\"";
    } else if (ThucPhamTuoiSong* ts = dynamic_cast<ThucPhamTuoiSong*>(sp)) {
        json << ",\"hanSuDung\":" << ts->getHanDung()
             << ",\"conLaiNgay\":" << static_cast<int>(floor(ts->soNgayConLai()))
             << ",\"nhietDoBaoQuan\":" << fixed << setprecision(1) << ts->getNhietDoBaoQuan() << setprecision(0);
    } else if (CongNghe* cn = dynamic_cast<CongNghe*>(sp)) {
        json << ",\"thoiGianBaoHanh\":" << cn->getThoiGianBaoHanh()
             << ",\"canBaoQuanCanThan\":" << (cn->getCanBaoQuanCanThan() ? "true" : "false");
    } else if (DoGiaDung* gd = dynamic_cast<DoGiaDung*>(sp)) {
        json << ",\"chatLieu\":\"" << escapeJson(gd->getChatLieu()) << "\"";
    }
    json << "}";
    return json.str();
}

string WebServer::donHangJson(const DonHang* dh, bool kemChiTiet) const {
    string ma = maTrangThai(dh->getTrangThaiDonHang());
    time_t now = time(nullptr);
    UocTinhVanChuyen vc = uocTinhVanChuyenDon(dh);
    double tienHang = tongTienDon(dh->getMaDonHang());
    double tongCoShip = tienHang + vc.phiVanChuyen;
    time_t duKien = mocTinhHan(dh) + vc.soGiayGiaoDuKien;
    time_t hanChot = duKien + 3LL * 86400;
    bool quaHan = !laTrangThaiKetThuc(ma) && (now >= hanChot);

    ostringstream j;
    j << "{"
      << "\"maDonHang\":\"" << escapeJson(dh->getMaDonHang()) << "\","
      << "\"tenKhachHang\":\"" << escapeJson(dh->getTenKhachHang()) << "\","
      << "\"diaChi\":\"" << escapeJson(dh->getDiaChiKhachHang()) << "\","
      << "\"sdt\":\"" << escapeJson(dh->getSoDienThoaiKhachHang()) << "\","
      << "\"trangThaiMa\":\"" << ma << "\","
      << "\"trangThai\":\"" << nhanTrangThai(ma) << "\","
      << "\"ngayDat\":\"" << ngayGioHienThi(dh->getThoiGianTao()) << "\","
      << "\"thoiGianGiaoDuKien\":\"" << ngayGioHienThi(duKien) << "\","
      << "\"nhanThoiGianGiao\":\"" << escapeJson(vc.nhanThoiGianGiao) << "\","
      << "\"hanChotHoanThanh\":\"" << ngayGioHienThi(hanChot) << "\","
      << "\"maNguoiDung\":\"" << escapeJson(dh->getMaNguoiDung()) << "\","
      << "\"tienHang\":" << fixed << setprecision(0) << tienHang << ","
      << "\"phiVanChuyen\":" << fixed << setprecision(0) << vc.phiVanChuyen << ","
      << "\"tongTien\":" << fixed << setprecision(0) << tongCoShip << ","
      << "\"khoXuat\":\"" << escapeJson(vc.maKho + " (" + vc.thanhPhoKho + ")") << "\","
      << "\"quangDuongKm\":" << fixed << setprecision(1) << vc.quangDuongKm << setprecision(0) << ","
      << "\"loaiXe\":\"" << escapeJson(vc.loaiXe) << "\","
      << "\"quaHan3Ngay\":" << (quaHan ? "true" : "false") << ","
      << "\"coKhieuNai\":" << (coKhieuNaiDangMo(dh->getMaDonHang()) ? "true" : "false") << ",";

    const DanhGiaDonHang* dg = timDanhGia(dh->getMaDonHang());
    if (dg) {
        j << "\"danhGia\":{\"soSao\":" << dg->getSoSao()
          << ",\"noiDung\":\"" << escapeJson(dg->getNoiDung()) << "\""
          << ",\"khieuNai\":" << (dg->isKhieuNai() ? "true" : "false")
          << ",\"thoiGian\":\"" << ngayGioHienThi(dg->getThoiGianDanhGia()) << "\"},";
    } else {
        j << "\"danhGia\":null,";
    }

    j << "\"chiTiet\":[";
    bool dau = true;
    if (kemChiTiet) {
        for (const ChiTietDonHang& ct : qlDonHang.getDanhSachCTDH()) {
            if (ct.getMaDonHang() != dh->getMaDonHang()) continue;
            SanPham* sp = const_cast<QuanLySanPham&>(qlSanPham).timSanPhamTheoMa(ct.getMaSanPham());
            double donGia = ct.getSoLuong() > 0 ? ct.getThanhTien() / ct.getSoLuong() : 0;
            if (!dau) j << ",";
            dau = false;
            j << "{\"maSP\":\"" << escapeJson(ct.getMaSanPham()) << "\","
              << "\"tenSP\":\"" << escapeJson(sp ? sp->getTenSP() : ct.getMaSanPham()) << "\","
              << "\"soLuong\":" << ct.getSoLuong() << ","
              << "\"donGia\":" << fixed << setprecision(0) << donGia << ","
              << "\"thanhTien\":" << fixed << setprecision(0) << ct.getThanhTien() << "}";
        }
    }
    j << "]}";
    return j.str();
}

// -------------------------------------------------------------
// API: dang nhap / dang ky
// -------------------------------------------------------------
string WebServer::apiLogin(const string& body) {
    auto data = parseSimpleJson(body);
    string username = data["username"];
    string password = data["password"];
    string role = data["role"];

    if (username.empty() || password.empty()) {
        return loiJson("Vui lòng nhập tên đăng nhập và mật khẩu!");
    }

    // Tra cuu nhanh su ton tai cua username qua QuanLyTaiKhoan (cay tien to Trie O(L))
    TaiKhoan* matched = qlTaiKhoan.timTheoUsername(username);
    if (!matched) {
        return loiJson("Tên đăng nhập hoặc mật khẩu không chính xác!");
    }

    bool matKhauHopLe = matched->kiemTraMatKhau(md5impl::hex(password));
    if (!matKhauHopLe) {
        return loiJson("Tên đăng nhập hoặc mật khẩu không chính xác!");
    }

    if (role == "admin" && !matched->isAdmin()) {
        return loiJson("Tài khoản này không có quyền Quản trị viên!");
    }
    if (role == "customer" && !matched->isCustomer()) {
        return loiJson("Tài khoản này là tài khoản Quản trị, vui lòng chọn Quản trị viên.");
    }

    string hoTen = matched->getUsername();
    string sdt, diaChi;
    if (NguoiDung* nd = dynamic_cast<NguoiDung*>(matched)) {
        hoTen = nd->getHoTen();
        sdt = nd->getSoDienThoai();
        diaChi = nd->getDiaChi();
    }

    string token = taoToken();
    PhienDangNhap phien;
    phien.idNguoiDung = matched->getId();
    phien.vaiTro = matched->getVaiTro();
    phien.hetHan = time(nullptr) + THOI_HAN_PHIEN;
    phienDangNhap[token] = phien;

    ostringstream json;
    json << "{\"success\":true,\"token\":\"" << token << "\",\"user\":{"
         << "\"id\":\"" << matched->getId() << "\","
         << "\"username\":\"" << escapeJson(matched->getUsername()) << "\","
         << "\"role\":\"" << matched->getVaiTro() << "\","
         << "\"hoTen\":\"" << escapeJson(hoTen) << "\","
         << "\"soDienThoai\":\"" << escapeJson(sdt) << "\","
         << "\"diaChi\":\"" << escapeJson(diaChi) << "\"}}";
    return json.str();
}

string WebServer::apiLogout(const map<string, string>& headers) {
    auto it = headers.find("authorization");
    if (it != headers.end() && it->second.size() > 7) {
        phienDangNhap.erase(it->second.substr(7));
    }
    return "{\"success\":true}";
}

string WebServer::apiCheckUsername(const map<string, string>& params) {
    string username = params.count("username") ? params.at("username") : "";
    username = lamSachTruongFile(username);
    bool tonTai = false;
    if (!username.empty()) {
        tonTai = qlTaiKhoan.kiemTraUsernameTonTai(username);
    }
    ostringstream j;
    j << "{\"success\":true,\"username\":\"" << escapeJson(username)
      << "\",\"exists\":" << (tonTai ? "true" : "false") << "}";
    return j.str();
}

string WebServer::apiRegister(const string& body) {
    auto data = parseSimpleJson(body);
    string username = lamSachTruongFile(data["username"]);
    string password = data["password"];
    string hoTen = lamSachTruongFile(data["hoTen"]);
    string sdt = lamSachTruongFile(data["soDienThoai"]);
    string diaChi = lamSachTruongFile(data["diaChi"]);

    if (username.size() < 3 || username.size() > 30) {
        return loiJson("Tên đăng nhập phải từ 3 đến 30 ký tự.");
    }
    for (char c : username) {
        if (!(isalnum((unsigned char)c) || c == '_')) {
            return loiJson("Tên đăng nhập chỉ gồm chữ không dấu, số và dấu gạch dưới.");
        }
    }
    if (password.size() < 6) return loiJson("Mật khẩu phải có ít nhất 6 ký tự.");
    if (hoTen.empty() || diaChi.empty()) return loiJson("Vui lòng nhập họ tên và địa chỉ nhận hàng.");
    if (sdt.size() < 9 || sdt.size() > 11 || !all_of(sdt.begin(), sdt.end(), [](char c) { return isdigit((unsigned char)c) != 0; })) {
        return loiJson("Số điện thoại phải gồm 9 đến 11 chữ số.");
    }

    // Tra cuu bang QuanLyTaiKhoan (Cay tien to Trie O(L)) de chan trung lap ten dang nhap
    if (qlTaiKhoan.kiemTraUsernameTonTai(username)) {
        return loiJson("Tên đăng nhập đã được sử dụng!");
    }

    int maxId = 222000;
    for (TaiKhoan* tk : qlTaiKhoan.getDanhSachTaiKhoan()) {
        if (tk && tk->isCustomer()) {
            try { maxId = max(maxId, stoi(tk->getId())); } catch (...) {}
        }
    }
    string newId = to_string(maxId + 1);

    NguoiDung* ndMoi = new NguoiDung(newId, username, md5impl::hex(password), hoTen, sdt, diaChi);
    if (!qlTaiKhoan.dangKy(ndMoi)) {
        delete ndMoi;
        return loiJson("Tên đăng nhập đã được sử dụng!");
    }
    fileManager.ghiTaiKhoan(qlTaiKhoan.getDanhSachTaiKhoan());

    return "{\"success\":true,\"message\":\"Đăng ký tài khoản thành công! Hãy đăng nhập để mua hàng.\",\"userId\":\"" + newId + "\"}";
}

// -------------------------------------------------------------
// API: san pham
// -------------------------------------------------------------
string WebServer::apiGetProducts(const map<string, string>& params) {
    int sortType = 0;
    if (params.count("sort")) {
        try { sortType = stoi(params.at("sort")); } catch (...) {}
    }
    vector<SanPham*> danhSach = qlSanPham.layDanhSachSanPham(sortType);

    ostringstream json;
    json << "[";
    bool dau = true;
    for (SanPham* sp : danhSach) {
        if (!sp) continue;
        if (!dau) json << ",";
        dau = false;
        json << sanPhamJson(sp);
    }
    json << "]";
    return json.str();
}

string WebServer::apiSearchProducts(const map<string, string>& params) {
    string query = params.count("q") ? params.at("q") : "";
    int sortType = 0;
    if (params.count("sort")) {
        try { sortType = stoi(params.at("sort")); } catch (...) {}
    }

    size_t a = query.find_first_not_of(" \t");
    size_t b = query.find_last_not_of(" \t");
    query = (a == string::npos) ? "" : query.substr(a, b - a + 1);
    if (query.empty()) return apiGetProducts(params);

    vector<SanPham*> ketQua;
    set<string> daThem;
    auto them = [&](SanPham* sp) {
        if (sp && daThem.insert(sp->getMaSP()).second) ketQua.push_back(sp);
    };

    // 1. Ma san pham chinh xac: tra cuu bang bang bam
    string queryHoa = query;
    for (char& c : queryHoa) c = (char)toupper((unsigned char)c);
    them(qlSanPham.timSanPhamTheoMa(queryHoa));

    // 2. Tien to ten san pham: cay tien to (thu ca viet hoa chu dau)
    for (SanPham* sp : qlSanPham.timKiemTheoTen(query)) them(sp);
    if (islower((unsigned char)query[0])) {
        string hoaDau = query;
        hoaDau[0] = (char)toupper((unsigned char)hoaDau[0]);
        for (SanPham* sp : qlSanPham.timKiemTheoTen(hoaDau)) them(sp);
    }

    // 3. Khop tu khoa nam giua ten / danh muc, khong phan biet hoa thuong
    auto thuong = [](string s) {
        for (char& c : s) c = (char)tolower((unsigned char)c);
        return s;
    };
    string ql = thuong(query);
    vector<SanPham*> tatCa = qlSanPham.layDanhSachSanPham(sortType);
    for (SanPham* sp : tatCa) {
        if (!sp || daThem.count(sp->getMaSP())) continue;
        if (thuong(sp->getTenSP()).find(ql) != string::npos ||
            thuong(sp->getMaSP()).find(ql) != string::npos ||
            thuong(sp->getDanhMuc()).find(ql) != string::npos) {
            them(sp);
        }
    }

    // Co chon cach sap xep: giu thu tu cua danh sach da sap xep (QuickSort cua QuanLySanPham)
    if (sortType != 0) {
        vector<SanPham*> sapXep;
        for (SanPham* sp : tatCa) {
            if (sp && daThem.count(sp->getMaSP())) sapXep.push_back(sp);
        }
        ketQua = sapXep;
    }

    ostringstream json;
    json << "[";
    for (size_t i = 0; i < ketQua.size(); ++i) {
        if (i > 0) json << ",";
        json << sanPhamJson(ketQua[i]);
    }
    json << "]";
    return json.str();
}

string WebServer::apiAutocompleteProducts(const map<string, string>& params) {
    string query = params.count("q") ? params.at("q") : "";
    size_t a = query.find_first_not_of(" \t");
    size_t b = query.find_last_not_of(" \t");
    query = (a == string::npos) ? "" : query.substr(a, b - a + 1);
    if (query.empty()) return "[]";

    vector<SanPham*> ketQua;
    set<string> daThem;
    auto them = [&](SanPham* sp) {
        if (sp && daThem.insert(sp->getMaSP()).second) ketQua.push_back(sp);
    };

    // 1. Tra cuu tien to ten va ma SP bang cay Trie - O(L)
    for (SanPham* sp : qlSanPham.timKiemTheoTen(query)) them(sp);

    // 2. Tra cuu tien to chu dau viet hoa
    if (islower((unsigned char)query[0])) {
        string hoaDau = query;
        hoaDau[0] = (char)toupper((unsigned char)hoaDau[0]);
        for (SanPham* sp : qlSanPham.timKiemTheoTen(hoaDau)) them(sp);
    }

    // 3. Tra cuu tien to chu in hoa (ma SP nhu SP01)
    string hoaHet = query;
    for (char& c : hoaHet) c = (char)toupper((unsigned char)c);
    if (hoaHet != query) {
        for (SanPham* sp : qlSanPham.timKiemTheoTen(hoaHet)) them(sp);
    }

    // 4. Tim bo sung bang chuoi con neu ket qua con it
    if (ketQua.size() < 6) {
        auto thuong = [](string s) {
            for (char& c : s) c = (char)tolower((unsigned char)c);
            return s;
        };
        string ql = thuong(query);
        vector<SanPham*> tatCa = qlSanPham.layDanhSachSanPham(0);
        for (SanPham* sp : tatCa) {
            if (!sp || daThem.count(sp->getMaSP())) continue;
            if (thuong(sp->getTenSP()).find(ql) != string::npos ||
                thuong(sp->getMaSP()).find(ql) != string::npos) {
                them(sp);
                if (ketQua.size() >= 8) break;
            }
        }
    }

    ostringstream json;
    json << "[";
    for (size_t i = 0; i < ketQua.size() && i < 8; ++i) {
        if (i > 0) json << ",";
        json << sanPhamJson(ketQua[i]);
    }
    json << "]";
    return json.str();
}

string WebServer::apiGetProductDetail(const map<string, string>& params) {
    if (!params.count("id")) return loiJson("Thiếu mã sản phẩm!");
    SanPham* sp = qlSanPham.timSanPhamTheoMa(params.at("id"));
    if (!sp) return loiJson("Không tìm thấy sản phẩm!");
    return sanPhamJson(sp);
}

// Uoc tinh phi van chuyen & ngay giao du kien truoc khi dat hang (items dang "SP01:2,SP12:1")
string WebServer::apiEstimateShipping(const string& body) {
    auto data = parseSimpleJson(body);
    string itemsStr = data["items"];
    string diaChi = data["address"];

    double tongTienHang = 0.0;
    double tongPhiShip = 0.0;
    long long maxGiayGiao = 0;
    string nhanGiaoMax;
    time_t now = time(nullptr);

    ostringstream itemsJson;
    itemsJson << "[";
    bool dau = true;

    stringstream ss(itemsStr);
    string token;
    while (getline(ss, token, ',')) {
        if (token.empty()) continue;
        size_t colon = token.find(':');
        string maSP = (colon == string::npos) ? token : token.substr(0, colon);
        int qty = 1;
        if (colon != string::npos) {
            try { qty = stoi(token.substr(colon + 1)); } catch (...) { qty = 1; }
        }
        if (qty < 1) qty = 1;

        SanPham* sp = qlSanPham.timSanPhamTheoMa(maSP);
        if (!sp) continue;

        double tienHang = sp->getDonGia() * qty;
        UocTinhVanChuyen vc = QuanLyVanChuyen::uocTinhChoSanPham(maSP, tienHang, diaChi, qlSanPham, qlKhoNCC);
        tongTienHang += tienHang;
        tongPhiShip += vc.phiVanChuyen;
        if (vc.soGiayGiaoDuKien >= maxGiayGiao) {
            maxGiayGiao = vc.soGiayGiaoDuKien;
            nhanGiaoMax = vc.nhanThoiGianGiao;
        }

        if (!dau) itemsJson << ",";
        dau = false;
        itemsJson << "{"
                  << "\"maSP\":\"" << escapeJson(maSP) << "\","
                  << "\"tenSP\":\"" << escapeJson(sp->getTenSP()) << "\","
                  << "\"khoXuat\":\"" << escapeJson(vc.maKho + " (" + vc.thanhPhoKho + ")") << "\","
                  << "\"thanhPhoKho\":\"" << escapeJson(vc.thanhPhoKho) << "\","
                  << "\"thanhPhoKhach\":\"" << escapeJson(vc.thanhPhoKhach) << "\","
                  << "\"quangDuongKm\":" << fixed << setprecision(1) << vc.quangDuongKm << setprecision(0) << ","
                  << "\"loaiXe\":\"" << escapeJson(vc.loaiXe) << "\","
                  << "\"phiVanChuyen\":" << fixed << setprecision(0) << vc.phiVanChuyen << ","
                  << "\"ngayGiaoDuKien\":\"" << ngayGioHienThi(now + vc.soGiayGiaoDuKien) << "\","
                  << "\"nhanThoiGianGiao\":\"" << escapeJson(vc.nhanThoiGianGiao) << "\""
                  << "}";
    }
    itemsJson << "]";

    ostringstream res;
    res << "{\"success\":true,"
        << "\"tienHang\":" << fixed << setprecision(0) << tongTienHang << ","
        << "\"phiVanChuyen\":" << fixed << setprecision(0) << tongPhiShip << ","
        << "\"tongThanhToan\":" << fixed << setprecision(0) << (tongTienHang + tongPhiShip) << ","
        << "\"ngayGiaoDuKien\":\"" << (maxGiayGiao > 0 ? ngayGioHienThi(now + maxGiayGiao) : "") << "\","
        << "\"nhanThoiGianGiao\":\"" << escapeJson(nhanGiaoMax) << "\","
        << "\"chiTiet\":" << itemsJson.str() << "}";
    return res.str();
}

// -------------------------------------------------------------
// API: don hang (khach hang)
// -------------------------------------------------------------
string WebServer::apiCreateOrder(const string& body, const PhienDangNhap& phien) {
    auto data = parseSimpleJson(body);
    string productId = data["productId"];
    int qty = 0;
    try { qty = stoi(data["quantity"]); } catch (...) {}
    if (qty < 1 || qty > 1000) return loiJson("Số lượng phải từ 1 đến 1000.");

    SanPham* sp = qlSanPham.timSanPhamTheoMa(productId);
    if (!sp) return loiJson("Sản phẩm không tồn tại.");
    if (sp->canTieuHuy() || sp->daHetHan()) {
        return loiJson("Sản phẩm \"" + sp->getTenSP() + "\" đã đến ngưỡng tiêu hủy / hết hạn sử dụng nên tạm ngừng bán.");
    }

    string ten = lamSachTruongFile(data["customerName"]);
    string diaChi = lamSachTruongFile(data["address"]);
    string sdt = lamSachTruongFile(data["phone"]);
    if (NguoiDung* nd = dynamic_cast<NguoiDung*>(timTaiKhoanTheoId(phien.idNguoiDung))) {
        if (ten.empty()) ten = nd->getHoTen();
        if (diaChi.empty()) diaChi = nd->getDiaChi();
        if (sdt.empty()) sdt = nd->getSoDienThoai();
    }
    if (ten.empty() || diaChi.empty() || sdt.empty()) {
        return loiJson("Vui lòng nhập đủ tên, địa chỉ và số điện thoại người nhận.");
    }

    // QuanLyDonHang::datHang tu sinh ma tu bo dem noi bo (khong biet cac don da nap tu file nen co the trung ma),
    // vi vay lop web tu sinh ma khong trung roi dua don vao BST + hang doi FIFO qua themDonHangCoSan.
    int maxDH = 0, maxCT = 0;
    for (DonHang* dh : qlDonHang.getDanhSachDonHang()) {
        if (dh && dh->getMaDonHang().size() > 2) {
            try { maxDH = max(maxDH, stoi(dh->getMaDonHang().substr(2))); } catch (...) {}
        }
    }
    for (const ChiTietDonHang& ct : qlDonHang.getDanhSachCTDH()) {
        if (ct.getMaChiTiet().size() > 2) {
            try { maxCT = max(maxCT, stoi(ct.getMaChiTiet().substr(2))); } catch (...) {}
        }
    }
    auto dinhDang = [](const char* tienTo, int so) {
        ostringstream o;
        o << tienTo << setw(3) << setfill('0') << so;
        return o.str();
    };
    string maDH = dinhDang("DH", maxDH + 1);
    string maCT = dinhDang("CT", maxCT + 1);

    time_t now = time(nullptr);
    DonHang* dh = new DonHang(maDH, ten, diaChi, sdt, chuoiNoiBo("CHO_DUYET"), ngayGioHienThi(now), phien.idNguoiDung, now);
    ChiTietDonHang ct(maCT, maDH, productId, qty, sp->getDonGia());
    qlDonHang.themDonHangCoSan(dh, vector<ChiTietDonHang>{ct});
    luuDuLieuHeThong();

    string thongBao = "Đặt hàng thành công! Đơn " + maDH + " đang chờ duyệt.";
    if (sp->getSoLuongTonKho() < qty) {
        thongBao += " Kho hiện chưa đủ hàng, đơn sẽ chờ nhập thêm.";
    }
    return "{\"success\":true,\"orderId\":\"" + maDH + "\",\"message\":\"" + escapeJson(thongBao) + "\"}";
}

string WebServer::apiGetOrders(const PhienDangNhap& phien) {
    const bool laAdmin = (phien.vaiTro == "ADMIN");
    vector<DonHang*> ds = qlDonHang.getCayDonHang().layDanhSachSapXep(); // duyet trung thu tu BST theo ma don
    ostringstream json;
    json << "[";
    bool dau = true;
    for (DonHang* dh : ds) {
        if (!dh) continue;
        if (!laAdmin && dh->getMaNguoiDung() != phien.idNguoiDung) continue;
        if (!dau) json << ",";
        dau = false;
        json << donHangJson(dh, true);
    }
    json << "]";
    return json.str();
}

// Tra cuu don theo ma bang cay nhi phan tim kiem
string WebServer::apiLookupOrder(const map<string, string>& params, const PhienDangNhap& phien, int& status) {
    string ma = params.count("id") ? params.at("id") : "";
    for (char& c : ma) c = (char)toupper((unsigned char)c);
    size_t a = ma.find_first_not_of(" \t");
    size_t b = ma.find_last_not_of(" \t");
    ma = (a == string::npos) ? "" : ma.substr(a, b - a + 1);
    if (ma.empty()) {
        status = 400;
        return loiJson("Vui lòng nhập mã đơn hàng.");
    }
    DonHang* dh = qlDonHang.timDonHangTheoMa(ma);
    // Khach chi duoc xem don cua minh; tra loi giong nhau de khong lo don cua nguoi khac
    if (!dh || (phien.vaiTro != "ADMIN" && dh->getMaNguoiDung() != phien.idNguoiDung)) {
        status = 404;
        return loiJson("Không tìm thấy đơn hàng " + ma + ".");
    }
    return "{\"success\":true,\"order\":" + donHangJson(dh, true) + "}";
}

string WebServer::apiCancelOrder(const string& body, const PhienDangNhap& phien) {
    auto data = parseSimpleJson(body);
    string maDH = data["orderId"];
    DonHang* dh = qlDonHang.timDonHangTheoMa(maDH);
    if (!dh) return loiJson("Không tìm thấy đơn hàng.");

    const bool laAdmin = (phien.vaiTro == "ADMIN");
    if (!laAdmin && dh->getMaNguoiDung() != phien.idNguoiDung) return loiJson("Không tìm thấy đơn hàng.");

    string ma = maTrangThai(dh->getTrangThaiDonHang());
    if (ma != "CHO_DUYET" && ma != "DANG_CHO_HANG") {
        return loiJson("Chỉ hủy được đơn đang chờ duyệt hoặc chờ hàng.");
    }
    if (qlDonHang.huyDonHang(maDH, laAdmin ? "" : phien.idNguoiDung)) {
        luuDuLieuHeThong();
        return "{\"success\":true,\"message\":\"Đã hủy đơn hàng " + maDH + ".\"}";
    }
    return loiJson("Không thể hủy đơn hàng này.");
}

// Khach xac nhan da nhan hang (co the kem danh gia). Don chuyen "Da hoan thanh" va ghi nhan doanh thu.
string WebServer::apiConfirmReceived(const string& body, const PhienDangNhap& phien) {
    auto data = parseSimpleJson(body);
    string maDH = data["orderId"];
    DonHang* dh = qlDonHang.timDonHangTheoMa(maDH);
    if (!dh || dh->getMaNguoiDung() != phien.idNguoiDung) return loiJson("Không tìm thấy đơn hàng.");
    if (maTrangThai(dh->getTrangThaiDonHang()) != "DANG_GIAO") {
        return loiJson("Chỉ xác nhận được đơn đang giao.");
    }

    int sao = 0;
    try { sao = stoi(data["soSao"]); } catch (...) {}
    string noiDung = lamSachTruongFile(data["noiDung"]);
    if (noiDung.size() > 500) noiDung.resize(500);

    if (sao != 0 || !noiDung.empty()) {
        if (sao < 1 || sao > 5) return loiJson("Số sao phải từ 1 đến 5.");
        bool daCo = false;
        for (DanhGiaDonHang& dg : danhSachDanhGia) {
            if (dg.getMaDonHang() == maDH) {
                dg.capNhatDanhGia(sao, noiDung);
                daCo = true;
            }
        }
        if (!daCo) {
            ostringstream ma;
            ma << "DG" << setw(3) << setfill('0') << (danhSachDanhGia.size() + 1);
            danhSachDanhGia.push_back(DanhGiaDonHang(ma.str(), maDH, phien.idNguoiDung, sao, noiDung, false, time(nullptr)));
        }
    } else {
        // Xac nhan khong kem y kien: xoa khieu nai cu (neu co) vi khach da nhan duoc hang
        for (auto it = danhSachDanhGia.begin(); it != danhSachDanhGia.end(); ++it) {
            if (it->getMaDonHang() == maDH && it->isKhieuNai()) { danhSachDanhGia.erase(it); break; }
        }
    }

    dh->setTrangThaiDonHang(chuoiNoiBo("DA_HOAN_THANH"));
    ghiNhanDoanhThu(dh);
    luuDuLieuHeThong();
    return "{\"success\":true,\"message\":\"Cảm ơn bạn! Đơn " + maDH + " đã hoàn thành.\"}";
}

// Khach bao su co: don giu o "Dang giao", khong tu dong hoan thanh
string WebServer::apiComplainOrder(const string& body, const PhienDangNhap& phien) {
    auto data = parseSimpleJson(body);
    string maDH = data["orderId"];
    DonHang* dh = qlDonHang.timDonHangTheoMa(maDH);
    if (!dh || dh->getMaNguoiDung() != phien.idNguoiDung) return loiJson("Không tìm thấy đơn hàng.");
    if (maTrangThai(dh->getTrangThaiDonHang()) != "DANG_GIAO") {
        return loiJson("Chỉ khiếu nại được đơn đang giao.");
    }
    string noiDung = lamSachTruongFile(data["noiDung"]);
    if (noiDung.empty()) return loiJson("Vui lòng mô tả sự cố của đơn hàng.");
    if (noiDung.size() > 500) noiDung.resize(500);

    bool daCo = false;
    for (DanhGiaDonHang& dg : danhSachDanhGia) {
        if (dg.getMaDonHang() == maDH) {
            dg.baoCaoKhieuNai(noiDung);
            daCo = true;
        }
    }
    if (!daCo) {
        ostringstream ma;
        ma << "DG" << setw(3) << setfill('0') << (danhSachDanhGia.size() + 1);
        danhSachDanhGia.push_back(DanhGiaDonHang(ma.str(), maDH, phien.idNguoiDung, 1, noiDung, true, time(nullptr)));
    }
    luuDuLieuHeThong();
    return "{\"success\":true,\"message\":\"Đã ghi nhận khiếu nại. Đơn được giữ lại để cửa hàng kiểm tra.\"}";
}

// Danh gia don da hoan thanh
string WebServer::apiReviewOrder(const string& body, const PhienDangNhap& phien) {
    auto data = parseSimpleJson(body);
    string maDH = data["orderId"];
    DonHang* dh = qlDonHang.timDonHangTheoMa(maDH);
    if (!dh || dh->getMaNguoiDung() != phien.idNguoiDung) return loiJson("Không tìm thấy đơn hàng.");
    if (maTrangThai(dh->getTrangThaiDonHang()) != "DA_HOAN_THANH") {
        return loiJson("Chỉ đánh giá được đơn đã hoàn thành.");
    }
    int sao = 0;
    try { sao = stoi(data["soSao"]); } catch (...) {}
    if (sao < 1 || sao > 5) return loiJson("Số sao phải từ 1 đến 5.");
    string noiDung = lamSachTruongFile(data["noiDung"]);
    if (noiDung.size() > 500) noiDung.resize(500);

    for (const DanhGiaDonHang& dg : danhSachDanhGia) {
        if (dg.getMaDonHang() == maDH && !dg.isKhieuNai()) return loiJson("Đơn này đã được đánh giá.");
    }
    bool daCo = false;
    for (DanhGiaDonHang& dg : danhSachDanhGia) {
        if (dg.getMaDonHang() == maDH) {
            dg.setSoSao(sao);
            dg.setNoiDung(noiDung);
            dg.setLaKhieuNai(false);
            dg.setThoiGianDanhGia(time(nullptr));
            daCo = true;
        }
    }
    if (!daCo) {
        ostringstream ma;
        ma << "DG" << setw(3) << setfill('0') << (danhSachDanhGia.size() + 1);
        danhSachDanhGia.push_back(DanhGiaDonHang(ma.str(), maDH, phien.idNguoiDung, sao, noiDung, false, time(nullptr)));
    }
    luuDuLieuHeThong();
    return "{\"success\":true,\"message\":\"Cảm ơn bạn đã đánh giá!\"}";
}

// -------------------------------------------------------------
// API: quan tri - don hang
// -------------------------------------------------------------
string WebServer::apiGetOrderQueue() {
    ostringstream json;
    json << "[";
    bool dau = true;
    for (DonHang* dh : qlDonHang.getDanhSachDonHang()) {
        if (!dh) continue;
        if (maTrangThai(dh->getTrangThaiDonHang()) != "CHO_DUYET") continue;
        if (!dau) json << ",";
        dau = false;
        json << donHangJson(dh, true);
    }
    json << "]";
    return json.str();
}

string WebServer::apiGetPendingOrders() {
    ostringstream json;
    json << "[";
    bool dau = true;
    for (DonHang* dh : qlDonHang.getDanhSachDonHang()) {
        if (!dh) continue;
        if (maTrangThai(dh->getTrangThaiDonHang()) != "DANG_CHO_HANG") continue;
        if (!dau) json << ",";
        dau = false;
        json << donHangJson(dh, true);
    }
    json << "]";
    return json.str();
}

string WebServer::apiGetOverdueOrders() {
    time_t now = time(nullptr);
    ostringstream json;
    json << "[";
    bool dau = true;
    for (DonHang* dh : qlDonHang.getDanhSachDonHang()) {
        if (!dh) continue;
        string ma = maTrangThai(dh->getTrangThaiDonHang());
        if (laTrangThaiKetThuc(ma)) continue;
        if (!daQuaHan3NgaySoVoiGiaoDuKien(dh, now)) continue;
        if (!dau) json << ",";
        dau = false;
        json << donHangJson(dh, true);
    }
    json << "]";
    return json.str();
}

string WebServer::apiApproveOrder() {
    string thongBao;
    bool ok = qlDonHang.duyetDonHangTiepTheo(qlSanPham, thongBao);
    if (ok) {
        luuDuLieuHeThong();
        return "{\"success\":true,\"message\":\"" + escapeJson(thongBao) + "\"}";
    } else {
        return loiJson(thongBao.empty() ? "Hàng đợi rỗng hoặc không thể duyệt đơn tiếp theo." : thongBao);
    }
}

// Chuyen trang thai don hang tu "Da duyet" sang "Dang giao" (bat dau van chuyen)
string WebServer::apiShipOrder(const string& body) {
    auto data = parseSimpleJson(body);
    string maDH = data["orderId"];
    DonHang* dh = qlDonHang.timDonHangTheoMa(maDH);
    if (!dh) return loiJson("Không tìm thấy đơn hàng: " + maDH);

    string ma = maTrangThai(dh->getTrangThaiDonHang());
    if (ma != "DA_DUYET") {
        return loiJson("Chỉ chuyển giao hàng cho đơn đã được duyệt kho (Đã duyệt)!");
    }

    // Dieu phoi phuong tien & tinh cuoc van chuyen theo vung/khoang cach qua VanChuyen / PhuongTien
    UocTinhVanChuyen vc = uocTinhVanChuyenDon(dh);
    double quangDuongKm = vc.quangDuongKm;
    double phiShip = vc.phiVanChuyen;
    string loaiXe = vc.loaiXe;

    if (data.count("quangDuongKm")) {
        try {
            double km = stod(data["quangDuongKm"]);
            if (km > 0.0) {
                quangDuongKm = km;
                bool coHangTuoiSong = (loaiXe.find("Lanh") != string::npos);
                phiShip = QuanLyVanChuyen::tinhPhiVanChuyenTheoXe(quangDuongKm, tongTienDon(maDH), coHangTuoiSong, loaiXe);
            }
        } catch (...) {}
    }

    dh->setTrangThaiDonHang(chuoiNoiBo("DANG_GIAO"));
    thoiGianGiaoHang[maDH] = time(nullptr);
    luuDuLieuHeThong();

    ostringstream msg;
    msg << "Đơn hàng " << maDH << " xuất từ " << vc.maKho << " (" << vc.thanhPhoKho << ") → " << vc.thanhPhoKhach
        << " (~" << fixed << setprecision(1) << quangDuongKm << " km) bằng " << loaiXe
        << " (Phí ship: " << fixed << setprecision(0) << phiShip << " đ)!";
    ostringstream res;
    res << "{\"success\":true,\"message\":\"" << escapeJson(msg.str()) << "\","
        << "\"loaiXe\":\"" << escapeJson(loaiXe) << "\","
        << "\"quangDuongKm\":" << fixed << setprecision(1) << quangDuongKm << setprecision(0) << ","
        << "\"phiVanChuyen\":" << fixed << setprecision(0) << phiShip << "}";
    return res.str();
}

string WebServer::apiResolveComplaint(const string& body) {
    auto data = parseSimpleJson(body);
    string maDH = data["orderId"];
    string action = data["action"];
    string ghiChu = lamSachTruongFile(data["note"]);

    DonHang* dh = qlDonHang.timDonHangTheoMa(maDH);
    if (!dh) return loiJson("Không tìm thấy đơn hàng: " + maDH);

    if (maTrangThai(dh->getTrangThaiDonHang()) != "DANG_GIAO") {
        return loiJson("Chỉ xử lý khiếu nại cho đơn hàng đang ở trạng thái Đang giao.");
    }

    DanhGiaDonHang* dgPtr = nullptr;
    for (DanhGiaDonHang& dg : danhSachDanhGia) {
        if (dg.getMaDonHang() == maDH && dg.isKhieuNai()) {
            dgPtr = &dg;
            break;
        }
    }
    if (!dgPtr) {
        return loiJson("Đơn hàng " + maDH + " hiện không có khiếu nại đang mở.");
    }

    time_t now = time(nullptr);
    string noiDungCu = dgPtr->getNoiDung();

    if (action == "reship") {
        // Phuong an 1: Giao lai don hang -> dong co khieu nai, gia han moc giao hang 3 ngay moi
        dgPtr->setLaKhieuNai(false);
        string hauTo = " [Admin đã xử lý: Giao lại đơn" + (ghiChu.empty() ? "" : " - " + ghiChu) + "]";
        string noiDungMoi = noiDungCu + hauTo;
        if (noiDungMoi.size() > 500) noiDungMoi.resize(500);
        dgPtr->setNoiDung(noiDungMoi);
        dgPtr->setThoiGianDanhGia(now);

        thoiGianGiaoHang[maDH] = now;
        luuDuLieuHeThong();
        return "{\"success\":true,\"message\":\"Đã xử lý khiếu nại đơn " + maDH + ": Chuyển giao lại và gia hạn thời gian xác nhận 3 ngày mới.\"}";
    }

    if (action == "refund_cancel") {
        // Phuong an 2: Huy don & Hoan tien -> chuyen DA_HUY, khong tinh doanh thu, hoan kho thong minh theo Da hinh OOP
        dh->setTrangThaiDonHang(chuoiNoiBo("DA_HUY"));
        thoiGianGiaoHang.erase(maDH);

        dgPtr->setLaKhieuNai(false);
        string hauTo = " [Admin đã xử lý: Hủy đơn & Hoàn tiền" + (ghiChu.empty() ? "" : " - " + ghiChu) + "]";
        string noiDungMoi = noiDungCu + hauTo;
        if (noiDungMoi.size() > 500) noiDungMoi.resize(500);
        dgPtr->setNoiDung(noiDungMoi);
        dgPtr->setThoiGianDanhGia(now);

        int soMonHoanKho = 0;
        int soMonKhongHoan = 0;
        for (const ChiTietDonHang& ct : qlDonHang.getDanhSachCTDH()) {
            if (ct.getMaDonHang() != maDH) continue;
            SanPham* sp = qlSanPham.timSanPhamTheoMa(ct.getMaSanPham());
            if (!sp) continue;

            // Da hinh OOP: hang con han su dung (!canTieuHuy) se duoc hoan lai kho va tiep tuc theo doi qua MinHeap;
            // chi khong hoan kho neu san pham da cham nguong tieu huy / het han
            if (!sp->canTieuHuy(now)) {
                qlSanPham.capNhatSoLuongKho(sp->getMaSP(), ct.getSoLuong());
                soMonHoanKho++;
            } else {
                soMonKhongHoan++;
            }
        }

        if (soMonHoanKho > 0) {
            thuHoiDonPending();
        }
        luuDuLieuHeThong();

        ostringstream msg;
        msg << "Đã hủy đơn " << maDH << " & xác nhận hoàn tiền cho khách (không ghi nhận doanh thu). ";
        if (soMonHoanKho > 0 && soMonKhongHoan > 0) {
            msg << "Đã hoàn kho " << soMonHoanKho << " mặt hàng còn hạn sử dụng, không hoàn kho " << soMonKhongHoan << " mặt hàng đã chạm ngưỡng tiêu hủy/hết hạn.";
        } else if (soMonHoanKho > 0) {
            msg << "Đã hoàn lại tồn kho cho " << soMonHoanKho << " mặt hàng (vẫn tiếp tục theo dõi hạn dùng qua MinHeap) và kiểm tra khôi phục đơn treo.";
        } else if (soMonKhongHoan > 0) {
            msg << "Không hoàn kho do sản phẩm đã chạm ngưỡng tiêu hủy / hết hạn sử dụng.";
        }
        return "{\"success\":true,\"message\":\"" + escapeJson(msg.str()) + "\"}";
    }

    return loiJson("Hành động xử lý không hợp lệ (chỉ hỗ trợ 'reship' hoặc 'refund_cancel').");
}

string WebServer::apiGetReviews() {
    ostringstream json;
    json << "[";
    bool dau = true;
    for (const DanhGiaDonHang& dg : danhSachDanhGia) {
        if (!dau) json << ",";
        dau = false;
        DonHang* dh = qlDonHang.timDonHangTheoMa(dg.getMaDonHang());
        string tenKH = dh ? dh->getTenKhachHang() : dg.getMaNguoiDung();
        string maTT = dh ? maTrangThai(dh->getTrangThaiDonHang()) : "KHAC";
        json << "{"
             << "\"maDanhGia\":\"" << escapeJson(dg.getMaDanhGia()) << "\","
             << "\"maDonHang\":\"" << escapeJson(dg.getMaDonHang()) << "\","
             << "\"maNguoiDung\":\"" << escapeJson(dg.getMaNguoiDung()) << "\","
             << "\"tenKhachHang\":\"" << escapeJson(tenKH) << "\","
             << "\"trangThaiMa\":\"" << maTT << "\","
             << "\"trangThai\":\"" << escapeJson(nhanTrangThai(maTT)) << "\","
             << "\"soSao\":" << dg.getSoSao() << ","
             << "\"noiDung\":\"" << escapeJson(dg.getNoiDung()) << "\","
             << "\"laKhieuNai\":" << (dg.isKhieuNai() ? "true" : "false") << ","
             << "\"thoiGian\":\"" << ngayGioHienThi(dg.getThoiGianDanhGia()) << "\""
             << "}";
    }
    json << "]";
    return json.str();
}

// -------------------------------------------------------------
// API: quan tri - kho & nha cung cap
// -------------------------------------------------------------
string WebServer::apiGetWarehouseAlerts() {
    time_t now = time(nullptr);
    // 1) Canh bao sap het han (da hinh: ThucPhamThuong <= 15 ngay & > 5 ngay, ThucPhamTuoiSong <= 3 ngay & > 0 ngay)
    vector<ThucPham*> sapHetHan = qlSanPham.kiemTraCanhBaoSapHetHanDaHinh(now);

    // 2) Lo hang da tu dong tieu huy / cham nguong het han (tonKho = 0, can nhap lo moi)
    vector<SanPham*> ds = qlSanPham.layDanhSachSanPham(0);
    vector<SanPham*> tonKhoThap;
    vector<ThucPham*> daTieuHuyList;

    for (SanPham* sp : ds) {
        if (!sp) continue;
        ThucPham* tp = dynamic_cast<ThucPham*>(sp);
        if (tp && tp->canTieuHuy(now)) {
            daTieuHuyList.push_back(tp);
            continue;
        }
        if (sp->getSoLuongTonKho() <= 10) {
            tonKhoThap.push_back(sp);
        }
    }

    sort(daTieuHuyList.begin(), daTieuHuyList.end(), [now](ThucPham* a, ThucPham* b) {
        return a->soNgayConLai(now) < b->soNgayConLai(now);
    });

    ostringstream json;
    json << "{\"expiryAlerts\":[";
    for (size_t i = 0; i < sapHetHan.size(); ++i) {
        if (i > 0) json << ",";
        int conLai = max(1, static_cast<int>(ceil(sapHetHan[i]->soNgayConLai(now))));
        json << "{"
             << "\"maSP\":\"" << escapeJson(sapHetHan[i]->getMaSP()) << "\","
             << "\"tenSP\":\"" << escapeJson(sapHetHan[i]->getTenSP()) << "\","
             << "\"loaiSP\":\"" << escapeJson(sapHetHan[i]->getLoaiSP()) << "\","
             << "\"tonKho\":" << sapHetHan[i]->getSoLuongTonKho() << ","
             << "\"conLaiNgay\":" << conLai << ","
             << "\"nguongCanhBao\":" << sapHetHan[i]->nguongCanhBaoNgay() << ","
             << "\"nguongTieuHuy\":" << sapHetHan[i]->nguongTieuHuyNgay()
             << "}";
    }
    json << "],\"disposedAlerts\":[";
    for (size_t i = 0; i < daTieuHuyList.size(); ++i) {
        if (i > 0) json << ",";
        ThucPham* tp = daTieuHuyList[i];
        int conLai = static_cast<int>(floor(tp->soNgayConLai(now)));
        int slDaHuy = 0;
        string thoiGianHuy = "";
        for (const auto& nk : nhatKyTieuHuy) {
            if (nk.maSP == tp->getMaSP()) {
                slDaHuy = nk.soLuongTieuHuy;
                thoiGianHuy = ngayGioHienThi(nk.thoiGian);
                break;
            }
        }
        json << "{"
             << "\"maSP\":\"" << escapeJson(tp->getMaSP()) << "\","
             << "\"tenSP\":\"" << escapeJson(tp->getTenSP()) << "\","
             << "\"loaiSP\":\"" << escapeJson(tp->getLoaiSP()) << "\","
             << "\"tonKho\":" << tp->getSoLuongTonKho() << ","
             << "\"soLuongDaTieuHuy\":" << slDaHuy << ","
             << "\"conLaiNgay\":" << conLai << ","
             << "\"nguongTieuHuy\":" << tp->nguongTieuHuyNgay() << ","
             << "\"hanDungSoNgay\":" << tp->getHanDungSoNgay() << ","
             << "\"thoiGianTieuHuy\":\"" << escapeJson(thoiGianHuy) << "\""
             << "}";
    }
    json << "],\"stockAlerts\":[";
    for (size_t i = 0; i < tonKhoThap.size(); ++i) {
        if (i > 0) json << ",";
        json << "{"
             << "\"maSP\":\"" << escapeJson(tonKhoThap[i]->getMaSP()) << "\","
             << "\"tenSP\":\"" << escapeJson(tonKhoThap[i]->getTenSP()) << "\","
             << "\"tonKho\":" << tonKhoThap[i]->getSoLuongTonKho()
             << "}";
    }
    json << "],\"pendingCount\":" << qlDonHang.getHangDoi().getPendingCount() << "}";
    return json.str();
}

string WebServer::apiRestockBatch(const string& body) {
    auto data = parseSimpleJson(body);
    string maSP = data["maSP"];
    int soLuong = 0;
    try { soLuong = stoi(data["soLuong"]); } catch (...) {}
    if (maSP.empty()) return loiJson("Thiếu mã sản phẩm cần nhập lô mới.");
    if (soLuong < 1 || soLuong > 10000) return loiJson("Số lượng nhập lô mới phải từ 1 đến 10000.");

    SanPham* sp = qlSanPham.timSanPhamTheoMa(maSP);
    if (!sp) return loiJson("Không tìm thấy sản phẩm " + maSP + ".");

    string loiSucChua;
    if (!qlKhoNCC.kiemTraSucChuaKho(maSP, sp->getSoLuongTonKho() + soLuong, loiSucChua)) {
        return loiJson(loiSucChua);
    }

    if (!qlSanPham.nhapLoHangMoi(maSP, soLuong)) {
        return loiJson("Không thể nhập lô hàng mới cho sản phẩm " + maSP + ".");
    }

    // Xoa khoi nhat ky tieu huy phien vi da thay the bang lo moi
    nhatKyTieuHuy.erase(
        remove_if(nhatKyTieuHuy.begin(), nhatKyTieuHuy.end(),
                  [&maSP](const NhatKyTieuHuy& nk) { return nk.maSP == maSP; }),
        nhatKyTieuHuy.end()
    );

    thuHoiDonPending();
    luuDuLieuHeThong();

    ostringstream msg;
    msg << "Đã nhập lô hàng mới cho [" << maSP << "] " << sp->getTenSP()
        << " (+" << soLuong << ", tồn hiện tại: " << sp->getSoLuongTonKho() << ").";
    if (ThucPham* tp = dynamic_cast<ThucPham*>(sp)) {
        msg << " Ngày sản xuất đã cập nhật về hôm nay (hạn dùng mới: " << tp->getHanDungSoNgay() << " ngày).";
    }
    return "{\"success\":true,\"message\":\"" + escapeJson(msg.str()) + "\"}";
}

string WebServer::apiGetWarehouses() {
    ostringstream json;
    json << "[";
    const auto& dsKho = qlKhoNCC.getDanhSachKho();
    for (size_t i = 0; i < dsKho.size(); ++i) {
        if (!dsKho[i]) continue;
        if (i > 0) json << ",";
        SanPham* sp = qlSanPham.timSanPhamTheoMa(dsKho[i]->getMaSanPham());
        json << "{"
             << "\"maKho\":\"" << escapeJson(dsKho[i]->getMaKho()) << "\","
             << "\"viTri\":\"" << escapeJson(dsKho[i]->getViTri()) << "\","
             << "\"sucChua\":" << dsKho[i]->getSucChuaToiDa() << ","
             << "\"maSanPham\":\"" << escapeJson(dsKho[i]->getMaSanPham()) << "\","
             << "\"tenSanPham\":\"" << escapeJson(sp ? sp->getTenSP() : "Chưa gắn") << "\","
             << "\"tonKho\":" << (sp ? sp->getSoLuongTonKho() : 0)
             << "}";
    }
    json << "]";
    return json.str();
}

string WebServer::apiSaveWarehouse(const string& body) {
    auto data = parseSimpleJson(body);
    string maKho = lamSachTruongFile(data["maKho"]);
    string viTri = lamSachTruongFile(data["viTri"]);
    string maSP = lamSachTruongFile(data["maSanPham"]);
    int sucChua = 0;
    try { sucChua = stoi(data["sucChua"]); } catch (...) {}

    if (maKho.empty() || viTri.empty()) return loiJson("Mã kho và vị trí không được để trống!");
    if (sucChua <= 0) return loiJson("Sức chứa phải lớn hơn 0!");

    if (!maSP.empty()) {
        SanPham* sp = qlSanPham.timSanPhamTheoMa(maSP);
        if (sp && sp->getSoLuongTonKho() > sucChua) {
            return loiJson("Sức chứa (" + to_string(sucChua) + ") không thể nhỏ hơn tồn kho hiện tại của " +
                           maSP + " (" + to_string(sp->getSoLuongTonKho()) + ")!");
        }
    }

    qlKhoNCC.luuHoacCapNhatKho(maKho, viTri, sucChua, maSP);
    luuDuLieuHeThong();
    return "{\"success\":true,\"message\":\"Đã lưu thông tin kho " + maKho + " thành công!\"}";
}

string WebServer::apiDeleteWarehouse(const string& body) {
    auto data = parseSimpleJson(body);
    string maKho = data["maKho"];
    if (qlKhoNCC.xoaKho(maKho)) {
        luuDuLieuHeThong();
        return "{\"success\":true,\"message\":\"Đã xóa kho " + maKho + " thành công!\"}";
    }
    return loiJson("Không tìm thấy kho: " + maKho);
}

string WebServer::apiGetSuppliers() {
    ostringstream json;
    json << "[";
    const auto& dsNCC = qlKhoNCC.getDanhSachNCC();
    for (size_t i = 0; i < dsNCC.size(); ++i) {
        if (!dsNCC[i]) continue;
        if (i > 0) json << ",";
        json << "{"
             << "\"maNCC\":\"" << escapeJson(dsNCC[i]->getMaNhaCungCap()) << "\","
             << "\"tenCongTy\":\"" << escapeJson(dsNCC[i]->getTenCongTy()) << "\","
             << "\"diaChi\":\"" << escapeJson(dsNCC[i]->getDiaChi()) << "\","
             << "\"sdt\":\"" << escapeJson(dsNCC[i]->getSoDienThoai()) << "\","
             << "\"danhMuc\":\"" << escapeJson(dsNCC[i]->getDanhMucCungCap()) << "\""
             << "}";
    }
    json << "]";
    return json.str();
}

string WebServer::apiSaveSupplier(const string& body) {
    auto data = parseSimpleJson(body);
    string maNCC = lamSachTruongFile(data["maNCC"]);
    string tenCT = lamSachTruongFile(data["tenCongTy"]);
    string diaChi = lamSachTruongFile(data["diaChi"]);
    string sdt = lamSachTruongFile(data["sdt"]);
    string danhMuc = lamSachTruongFile(data["danhMuc"]);

    if (maNCC.empty() || tenCT.empty()) return loiJson("Mã và tên nhà cung cấp không được để trống!");

    qlKhoNCC.luuHoacCapNhatNCC(maNCC, tenCT, diaChi, sdt, danhMuc);
    luuDuLieuHeThong();
    return "{\"success\":true,\"message\":\"Đã lưu nhà cung cấp " + maNCC + " thành công!\"}";
}

string WebServer::apiDeleteSupplier(const string& body) {
    auto data = parseSimpleJson(body);
    string maNCC = data["maNCC"];
    if (qlKhoNCC.xoaNCC(maNCC)) {
        luuDuLieuHeThong();
        return "{\"success\":true,\"message\":\"Đã xóa nhà cung cấp " + maNCC + " thành công!\"}";
    }
    return loiJson("Không tìm thấy nhà cung cấp: " + maNCC);
}

// -------------------------------------------------------------
// API: quan tri - doanh thu & tong hop
// -------------------------------------------------------------
string WebServer::apiGetRevenues(const map<string, string>& params) {
    string startDate = params.count("startDate") ? params.at("startDate") : "";
    string endDate = params.count("endDate") ? params.at("endDate") : "";

    // 1. Loc ban ghi theo khoang thoi gian qua QuanLyDoanhThu
    vector<DoanhThuNgay> filtered = qlDoanhThu.locTheoKhoangNgay(startDate, endDate);

    // 2. Ap dung thuat toan tu class ThongKeDoanhThu (Thong ke mo ta + QuickSort + Hoi quy tuyen tinh OLS)
    ThongKeDoanhThu thongKe(filtered);
    double tongTien = thongKe.tinhTongDoanhThu();
    int tongDon = thongKe.tinhTongSoDonHang();
    int soNgay = thongKe.soNgayThongKe();
    double trungBinh = thongKe.tinhTrungBinhNgay();
    double trungVi = thongKe.tinhTrungViDoanhThu();

    string ngayDinh = "", ngayDay = "";
    double maxVal = thongKe.timDoanhThuCaoNhat(ngayDinh);
    double minVal = thongKe.timDoanhThuThapNhat(ngayDay);

    KetQuaXuHuong xuHuong = thongKe.phanTichXuHuong();

    // 3. Serialize ket qua chi tiet tung ngay kem diem tren duong xu huong (Trendline)
    ostringstream dsJson;
    dsJson << "[";
    bool dau = true;
    for (size_t i = 0; i < filtered.size(); i++) {
        if (!dau) dsJson << ",";
        dau = false;
        double trendY = (i < xuHuong.duongXuHuong.size()) ? xuHuong.duongXuHuong[i] : filtered[i].getTongDoanhThu();
        dsJson << "{"
               << "\"ngay\":\"" << escapeJson(filtered[i].getNgayThongKe()) << "\","
               << "\"doanhThu\":" << fixed << setprecision(0) << filtered[i].getTongDoanhThu() << ","
               << "\"soDon\":" << filtered[i].getTongSoDonHang() << ","
               << "\"trendValue\":" << fixed << setprecision(0) << trendY
               << "}";
    }
    dsJson << "]";

    ostringstream res;
    res << "{"
        << "\"tongDoanhThu\":" << fixed << setprecision(0) << tongTien << ","
        << "\"tongSoDon\":" << tongDon << ","
        << "\"soNgay\":" << soNgay << ","
        << "\"trungBinh\":" << fixed << setprecision(0) << trungBinh << ","
        << "\"trungVi\":" << fixed << setprecision(0) << trungVi << ","
        << "\"caoNhat\":" << fixed << setprecision(0) << maxVal << ","
        << "\"ngayDinh\":\"" << escapeJson(ngayDinh) << "\","
        << "\"thapNhat\":" << fixed << setprecision(0) << minVal << ","
        << "\"ngayDay\":\"" << escapeJson(ngayDay) << "\","
        << "\"heSoGoc\":" << fixed << setprecision(2) << xuHuong.heSoGoc << ","
        << "\"nhanXuHuong\":\"" << escapeJson(xuHuong.nhanXuHuong) << "\","
        << "\"tocDoTangTruong\":" << fixed << setprecision(1) << xuHuong.tocDoTangTruong << ","
        << "\"duBaoNgayKe\":" << fixed << setprecision(0) << xuHuong.duBaoNgayKe << ","
        << "\"danhSach\":" << dsJson.str()
        << "}";
    return res.str();
}

// -------------------------------------------------------------
// API: quan tri - san pham (CRUD, Tim kiem Trie & QuickSort ton kho)
// -------------------------------------------------------------
string WebServer::apiAdminGetProducts(const map<string, string>& params) {
    map<string, string> convertedParams = params;
    string sortStr = params.count("sort") ? params.at("sort") : "0";
    int sortType = 0;
    if (sortStr == "stock_asc" || sortStr == "3") sortType = 3;
    else if (sortStr == "stock_desc" || sortStr == "4") sortType = 4;
    else if (sortStr == "price_asc" || sortStr == "1") sortType = 1;
    else if (sortStr == "price_desc" || sortStr == "2") sortType = 2;
    else if (sortStr == "name_asc" || sortStr == "5") sortType = 5;
    else {
        try { sortType = stoi(sortStr); } catch (...) { sortType = 0; }
    }
    convertedParams["sort"] = to_string(sortType);

    if (convertedParams.count("q") && !convertedParams.at("q").empty()) {
        return apiSearchProducts(convertedParams);
    }
    return apiGetProducts(convertedParams);
}

string WebServer::apiAddProduct(const string& body) {
    auto data = parseSimpleJson(body);
    string loai = data["loaiSP"];
    string ma = lamSachTruongFile(data["maSP"]);
    string ten = lamSachTruongFile(data["tenSP"]);
    string dm = lamSachTruongFile(data["danhMuc"]);
    double gia = 0;
    int ton = 0;
    try { gia = stod(data["donGia"]); } catch (...) {}
    try { ton = stoi(data["soLuongTonKho"]); } catch (...) {}
    string ncc = data.count("maNCC") ? data["maNCC"] : "NCC01";
    time_t now = time(nullptr);

    if (ma.empty() || ten.empty()) return loiJson("Mã và tên sản phẩm không được để trống!");
    if (gia <= 0) return loiJson("Đơn giá phải lớn hơn 0!");

    SanPham* spMoi = nullptr;
    if (loai == "THUONG") {
        int hsd = 180;
        string quyCach = data.count("quyCach") ? data["quyCach"] : "Gói";
        if (data.count("hanSuDung")) {
            try { hsd = stoi(data["hanSuDung"]); } catch (...) {}
        }
        spMoi = new ThucPhamThuong(ma, ten, dm, gia, ton, ncc, now, hsd, quyCach);
    } else if (loai == "TUOI_SONG") {
        int hsd = 5;
        double nhietDo = 2.0;
        if (data.count("hanSuDung")) {
            try { hsd = stoi(data["hanSuDung"]); } catch (...) {}
        }
        if (data.count("nhietDo")) {
            try { nhietDo = stod(data["nhietDo"]); } catch (...) {}
        }
        spMoi = new ThucPhamTuoiSong(ma, ten, dm, gia, ton, ncc, now, hsd, nhietDo);
    } else if (loai == "CONG_NGHE") {
        int bh = 12;
        bool canBQ = false;
        if (data.count("baoHanh")) {
            try { bh = stoi(data["baoHanh"]); } catch (...) {}
        }
        if (data.count("canBaoQuanCanThan")) {
            canBQ = (data["canBaoQuanCanThan"] == "true" || data["canBaoQuanCanThan"] == "1");
        }
        spMoi = new CongNghe(ma, ten, dm, gia, ton, ncc, now, bh, canBQ);
    } else {
        string chatLieu = data.count("chatLieu") ? data["chatLieu"] : "Inox";
        spMoi = new DoGiaDung(ma, ten, dm, gia, ton, ncc, now, chatLieu);
    }

    bool ok = qlSanPham.themSanPham(spMoi);
    if (ok) {
        thuHoiDonPending();
        luuDuLieuHeThong();
        return "{\"success\":true,\"message\":\"Thêm sản phẩm " + ma + " thành công!\"}";
    } else {
        delete spMoi;
        return loiJson("Thêm thất bại. Mã sản phẩm " + ma + " đã tồn tại trong Bảng băm!");
    }
}

string WebServer::apiUpdateProduct(const string& body) {
    auto data = parseSimpleJson(body);
    string ma = data["maSP"];
    SanPham* sp = qlSanPham.timSanPhamTheoMa(ma);
    if (!sp) return loiJson("Không tìm thấy sản phẩm: " + ma);

    if (data.count("tenSP")) sp->setTenSP(lamSachTruongFile(data["tenSP"]));
    if (data.count("danhMuc")) sp->setDanhMuc(lamSachTruongFile(data["danhMuc"]));
    if (data.count("donGia")) {
        try { double g = stod(data["donGia"]); if (g > 0) sp->setDonGia(g); } catch (...) {}
    }
    if (data.count("soLuongTonKho")) {
        try {
            int t = stoi(data["soLuongTonKho"]);
            if (t >= 0) {
                string loiSucChua;
                if (!qlKhoNCC.kiemTraSucChuaKho(ma, t, loiSucChua)) {
                    return loiJson(loiSucChua);
                }
                sp->setSoLuongTonKho(t);
            }
        } catch (...) {}
    }
    if (data.count("maNCC")) sp->setMaNCC(lamSachTruongFile(data["maNCC"]));

    if (ThucPhamThuong* tp = dynamic_cast<ThucPhamThuong*>(sp)) {
        if (data.count("hanSuDung")) {
            try { tp->setHanDung(stoi(data["hanSuDung"])); } catch (...) {}
        }
        if (data.count("quyCach")) tp->setQuyCachDongGoi(lamSachTruongFile(data["quyCach"]));
    } else if (ThucPhamTuoiSong* ts = dynamic_cast<ThucPhamTuoiSong*>(sp)) {
        if (data.count("hanSuDung")) {
            try { ts->setHanDung(stoi(data["hanSuDung"])); } catch (...) {}
        }
        if (data.count("nhietDo")) {
            try { ts->setNhietDoBaoQuan(stod(data["nhietDo"])); } catch (...) {}
        }
    } else if (CongNghe* cn = dynamic_cast<CongNghe*>(sp)) {
        if (data.count("baoHanh")) {
            try { cn->setThoiGianBaoHanh(stoi(data["baoHanh"])); } catch (...) {}
        }
        if (data.count("canBaoQuanCanThan")) {
            cn->setCanBaoQuanCanThan(data["canBaoQuanCanThan"] == "true" || data["canBaoQuanCanThan"] == "1");
        }
    } else if (DoGiaDung* gd = dynamic_cast<DoGiaDung*>(sp)) {
        if (data.count("chatLieu")) gd->setChatLieu(lamSachTruongFile(data["chatLieu"]));
    }

    thuHoiDonPending();
    luuDuLieuHeThong();
    return "{\"success\":true,\"message\":\"Cập nhật thông tin sản phẩm " + ma + " thành công!\"}";
}

string WebServer::apiDeleteProduct(const string& body) {
    auto data = parseSimpleJson(body);
    string ma = data["maSP"];
    if (ma.empty()) return loiJson("Thiếu mã sản phẩm cần xóa!");

    bool ok = qlSanPham.xoaSanPham(ma);
    if (ok) {
        luuDuLieuHeThong();
        return "{\"success\":true,\"message\":\"Đã xóa sản phẩm " + ma + " khỏi hệ thống!\"}";
    }
    return loiJson("Không tìm thấy sản phẩm " + ma + " để xóa.");
}

string WebServer::apiUpdateStock(const string& body) {
    auto data = parseSimpleJson(body);
    string maSP = data["maSP"];
    int delta = 0;
    try { delta = stoi(data["delta"]); } catch (...) {}

    SanPham* sp = qlSanPham.timSanPhamTheoMa(maSP);
    if (!sp) return loiJson("Không tìm thấy sản phẩm hoặc số lượng tồn không hợp lệ!");

    if (delta > 0) {
        string loiSucChua;
        if (!qlKhoNCC.kiemTraSucChuaKho(maSP, sp->getSoLuongTonKho() + delta, loiSucChua)) {
            return loiJson(loiSucChua);
        }
    }

    bool ok = false;
    bool daNhapLoMoi = false;
    if (delta > 0 && dynamic_cast<ThucPham*>(sp) != nullptr &&
        (sp->canTieuHuy() || sp->getSoLuongTonKho() == 0)) {
        ok = qlSanPham.nhapLoHangMoi(maSP, delta);
        daNhapLoMoi = ok;
        if (ok) {
            nhatKyTieuHuy.erase(
                remove_if(nhatKyTieuHuy.begin(), nhatKyTieuHuy.end(),
                          [&maSP](const NhatKyTieuHuy& nk) { return nk.maSP == maSP; }),
                nhatKyTieuHuy.end()
            );
        }
    } else {
        ok = qlSanPham.capNhatSoLuongKho(maSP, delta);
    }

    if (ok) {
        thuHoiDonPending();
        luuDuLieuHeThong();
        if (daNhapLoMoi) {
            return "{\"success\":true,\"message\":\"Đã nhập lô hàng mới (làm mới ngày sản xuất) và cập nhật tồn kho thành công!\"}";
        }
        return "{\"success\":true,\"message\":\"Cập nhật tồn kho thành công!\"}";
    } else {
        return loiJson("Không tìm thấy sản phẩm hoặc số lượng tồn không hợp lệ!");
    }
}

// -------------------------------------------------------------
// API: quan tri - tai khoan nguoi dung (CRUD)
// -------------------------------------------------------------
string WebServer::apiGetUsers() {
    ostringstream json;
    json << "[";
    bool dau = true;
    for (TaiKhoan* tk : qlTaiKhoan.getDanhSachTaiKhoan()) {
        if (!tk) continue;
        if (!dau) json << ",";
        dau = false;
        string hoTen = tk->getUsername();
        string sdt, diaChi;
        if (NguoiDung* nd = dynamic_cast<NguoiDung*>(tk)) {
            hoTen = nd->getHoTen();
            sdt = nd->getSoDienThoai();
            diaChi = nd->getDiaChi();
        }
        json << "{"
             << "\"id\":\"" << escapeJson(tk->getId()) << "\","
             << "\"username\":\"" << escapeJson(tk->getUsername()) << "\","
             << "\"role\":\"" << escapeJson(tk->getVaiTro()) << "\","
             << "\"hoTen\":\"" << escapeJson(hoTen) << "\","
             << "\"soDienThoai\":\"" << escapeJson(sdt) << "\","
             << "\"diaChi\":\"" << escapeJson(diaChi) << "\""
             << "}";
    }
    json << "]";
    return json.str();
}

string WebServer::apiSaveUser(const string& body, const PhienDangNhap& phien) {
    (void)phien;
    auto data = parseSimpleJson(body);
    string id = data["id"];
    string username = lamSachTruongFile(data["username"]);
    string password = data["password"];
    string role = data.count("role") ? data["role"] : "CUSTOMER";
    string hoTen = lamSachTruongFile(data["hoTen"]);
    string sdt = lamSachTruongFile(data["soDienThoai"]);
    string diaChi = lamSachTruongFile(data["diaChi"]);

    // Cap nhat nguoi dung da co
    if (!id.empty()) {
        TaiKhoan* tk = timTaiKhoanTheoId(id);
        if (!tk) return loiJson("Không tìm thấy tài khoản ID: " + id);
        if (NguoiDung* nd = dynamic_cast<NguoiDung*>(tk)) {
            nd->capNhatHoSo(hoTen, sdt, diaChi);
        }
        if (!password.empty()) {
            if (password.size() < 6) return loiJson("Mật khẩu mới phải từ 6 ký tự trở lên!");
            tk->setPasswordHash(md5impl::hex(password));
        }
        fileManager.ghiTaiKhoan(qlTaiKhoan.getDanhSachTaiKhoan());
        return "{\"success\":true,\"message\":\"Cập nhật thông tin tài khoản thành công!\"}";
    }

    // Tao tai khoan moi
    if (username.size() < 3) return loiJson("Tên đăng nhập phải từ 3 ký tự trở lên!");
    if (password.size() < 6) return loiJson("Mật khẩu phải từ 6 ký tự trở lên!");
    
    // Kiem tra chan trung lap ten dang nhap bang QuanLyTaiKhoan (cay tien to Trie O(L))
    if (qlTaiKhoan.kiemTraUsernameTonTai(username)) {
        return loiJson("Tên đăng nhập đã tồn tại!");
    }

    int maxId = (role == "ADMIN") ? 111000 : 222000;
    for (TaiKhoan* t : qlTaiKhoan.getDanhSachTaiKhoan()) {
        if (!t) continue;
        if ((role == "ADMIN" && t->isAdmin()) || (role != "ADMIN" && t->isCustomer())) {
            try { maxId = max(maxId, stoi(t->getId())); } catch (...) {}
        }
    }
    string newId = to_string(maxId + 1);

    TaiKhoan* tkMoi = nullptr;
    if (role == "ADMIN") {
        tkMoi = new Admin(newId, username, md5impl::hex(password));
    } else {
        tkMoi = new NguoiDung(newId, username, md5impl::hex(password),
                              hoTen.empty() ? username : hoTen, sdt, diaChi);
    }
    if (!qlTaiKhoan.dangKy(tkMoi)) {
        delete tkMoi;
        return loiJson("Tên đăng nhập đã tồn tại!");
    }
    fileManager.ghiTaiKhoan(qlTaiKhoan.getDanhSachTaiKhoan());
    return "{\"success\":true,\"message\":\"Tạo tài khoản " + username + " thành công!\",\"id\":\"" + newId + "\"}";
}

string WebServer::apiDeleteUser(const string& body, const PhienDangNhap& phien) {
    auto data = parseSimpleJson(body);
    string id = data["id"];
    if (id == phien.idNguoiDung) {
        return loiJson("Không thể tự xóa tài khoản của chính mình!");
    }
    if (qlTaiKhoan.xoaTaiKhoan(id)) {
        fileManager.ghiTaiKhoan(qlTaiKhoan.getDanhSachTaiKhoan());
        return "{\"success\":true,\"message\":\"Đã xóa tài khoản ID: " + id + " thành công!\"}";
    }
    return loiJson("Không tìm thấy tài khoản ID: " + id);
}

string WebServer::apiResetPassword(const string& body) {
    auto data = parseSimpleJson(body);
    string userId = data["userId"];
    string newPass = data["newPassword"];
    if (newPass.size() < 6) return loiJson("Mật khẩu mới phải từ 6 ký tự trở lên!");

    TaiKhoan* tk = timTaiKhoanTheoId(userId);
    if (!tk) return loiJson("Không tìm thấy tài khoản ID: " + userId);
    tk->setPasswordHash(md5impl::hex(newPass));
    fileManager.ghiTaiKhoan(qlTaiKhoan.getDanhSachTaiKhoan());
    return "{\"success\":true,\"message\":\"Đã đặt lại mật khẩu cho tài khoản " + tk->getUsername() + " thành công!\"}";
}

// -------------------------------------------------------------
// Tinh nang 19: AI Du doan xu huong (Gaussian Naive Bayes)
// -------------------------------------------------------------
string WebServer::apiAdminGetPredictions(const map<string, string>& params) {
    string loai = params.count("loai") ? params.at("loai") : "quay-lai";

    // Dong bo danh gia moi nhat
    duDoanXuHuong.dongBoDanhGia(danhSachDanhGia);

    ostringstream json;
    json << "{\"success\":true,\"loai\":\"" << escapeJson(loai) << "\","
         << "\"soMau\":" << duDoanXuHuong.getSoLuongMau() << ","
         << "\"thoiGian\":" << duDoanXuHuong.getThoiGianHuanLuyen() << ",\"data\":[";

    if (loai == "nhom" || loai == "san-pham") {
        auto ds = duDoanXuHuong.duDoanXuHuongSanPhamThangSau();
        for (size_t i = 0; i < ds.size(); ++i) {
            if (i > 0) json << ",";
            const auto& item = ds[i];
            json << "{"
                 << "\"maSanPham\":\"" << escapeJson(item.maSanPham) << "\","
                 << "\"tenSanPham\":\"" << escapeJson(item.tenSanPham) << "\","
                 << "\"loaiSP\":\"" << escapeJson(item.loaiSP) << "\","
                 << "\"soKhachMua\":" << item.soKhachMua << ","
                 << "\"tongSoLuongBan\":" << item.tongSoLuongBan << ","
                 << "\"soLuong30Ngay\":" << item.soLuong30Ngay << ","
                 << "\"soDonHang\":" << item.soDonHang << ","
                 << "\"doanhThu\":" << fixed << setprecision(0) << item.doanhThu << ","
                 << "\"diemDanhGiaTB\":" << fixed << setprecision(1) << item.diemDanhGiaTB << ","
                 << "\"xacSuat\":" << fixed << setprecision(1) << item.xacSuatDuocMuaNhieu << ","
                 << "\"tyLeDuBao\":" << fixed << setprecision(1) << item.tyLeDuBao << ","
                 << "\"xuHuong\":\"" << escapeJson(item.xuHuong) << "\""
                 << "}";
        }
    } else {
        auto ds = duDoanXuHuong.duDoanTatCaQuayLai();
        for (size_t i = 0; i < ds.size(); ++i) {
            if (i > 0) json << ",";
            const auto& item = ds[i];
            json << "{"
                 << "\"idKhachHang\":\"" << escapeJson(item.idKhachHang) << "\","
                 << "\"hoTen\":\"" << escapeJson(item.hoTen) << "\","
                 << "\"username\":\"" << escapeJson(item.username) << "\","
                 << "\"xacSuatQuayLai\":" << fixed << setprecision(1) << item.xacSuatQuayLai << ","
                 << "\"recencyNgay\":" << fixed << setprecision(1) << item.recencyNgay << ","
                 << "\"frequencyDon\":" << item.frequencyDon << ","
                 << "\"monetaryAOV\":" << fixed << setprecision(0) << item.monetaryAOV << ","
                 << "\"satisfactionSao\":" << fixed << setprecision(1) << item.satisfactionSao << ","
                 << "\"mucDo\":\"" << escapeJson(item.mucDo) << "\""
                 << "}";
        }
    }

    json << "]}";
    return json.str();
}

string WebServer::apiAdminRetrainPredictions() {
    duDoanXuHuong.dongBoDanhGia(danhSachDanhGia);
    bool ok = duDoanXuHuong.huanLuyen();
    if (ok) {
        return "{\"success\":true,\"message\":\"Huấn luyện lại mô hình Gaussian Naive Bayes thành công!\",\"soMau\":" +
               to_string(duDoanXuHuong.getSoLuongMau()) + "}";
    }
    return loiJson("Huấn luyện mô hình thất bại do chưa đủ dữ liệu!");
}

string WebServer::apiCustomerGetForecast(const map<string, string>& params, const PhienDangNhap& phien) {
    (void)params;
    duDoanXuHuong.dongBoDanhGia(danhSachDanhGia);

    KetQuaQuayLai kqQuayLai;
    KetQuaNhomSP kqNhom;
    bool ok = duDoanXuHuong.duDoanChoKhachHang(phien.idNguoiDung, kqQuayLai, kqNhom);

    if (!ok) {
        return "{\"success\":false,\"message\":\"Chưa có đủ lịch sử đơn hàng để đưa ra dự báo.\"}";
    }

    ostringstream json;
    json << "{\"success\":true,"
         << "\"soMau\":" << duDoanXuHuong.getSoLuongMau() << ","
         << "\"quayLai\":{"
         << "\"xacSuat\":" << fixed << setprecision(1) << kqQuayLai.xacSuatQuayLai << ","
         << "\"mucDo\":\"" << escapeJson(kqQuayLai.mucDo) << "\","
         << "\"recencyNgay\":" << fixed << setprecision(1) << kqQuayLai.recencyNgay << ","
         << "\"frequencyDon\":" << kqQuayLai.frequencyDon << ","
         << "\"monetaryAOV\":" << fixed << setprecision(0) << kqQuayLai.monetaryAOV << ","
         << "\"satisfactionSao\":" << fixed << setprecision(1) << kqQuayLai.satisfactionSao
         << "},"
         << "\"nhomSP\":{"
         << "\"nhomDuDoan\":\"" << escapeJson(kqNhom.nhomDuDoan) << "\","
         << "\"xacSuat\":" << fixed << setprecision(1) << kqNhom.xacSuatNhom << ","
         << "\"xacSuatThucPham\":" << (kqNhom.xacSuatCacNhom.size() > 0 ? kqNhom.xacSuatCacNhom[0] : 0.0) << ","
         << "\"xacSuatCongNghe\":" << (kqNhom.xacSuatCacNhom.size() > 1 ? kqNhom.xacSuatCacNhom[1] : 0.0) << ","
         << "\"xacSuatGiaDung\":" << (kqNhom.xacSuatCacNhom.size() > 2 ? kqNhom.xacSuatCacNhom[2] : 0.0)
         << "}}";
    return json.str();
}
