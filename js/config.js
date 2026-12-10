// ─────────────────────────────────────────────────────────────
//  ตั้งค่า Utayaku
//  • ถ้า firebaseConfig = null  → "โหมดทดลอง" เก็บข้อมูลในเบราว์เซอร์เครื่องนี้เท่านั้น
//  • ใส่ค่า config จาก Firebase Console แล้ว → ข้อมูลออนไลน์ คนอื่นเปิดดูได้
//  ดูขั้นตอนเต็มใน README.md
// ─────────────────────────────────────────────────────────────

// (ค่าเหล่านี้ไม่ใช่ความลับ ความปลอดภัยมาจาก firestore.rules)
export const firebaseConfig = {
  apiKey: "AIzaSyB5D7JZzkaxc3Tu6f4kY2jdfErmJT7FpmE",
  authDomain: "musictranslate-f899b.firebaseapp.com",
  projectId: "musictranslate-f899b",
  storageBucket: "musictranslate-f899b.firebasestorage.app",
  messagingSenderId: "954294648359",
  appId: "1:954294648359:web:8788dc24fa5c8afd52d802",
};

// UID ของคุณ (เจ้าของ) — ล็อกอินครั้งแรกแล้วกดเมนูโปรไฟล์ จะมีปุ่มคัดลอก UID ให้
// ต้องใส่ค่าเดียวกันใน firestore.rules ด้วย
export const OWNER_UID = "taADmGyqjGZfglGYtgeVa8pFtPa2";

export const SITE_TITLE = "Utayaku";
