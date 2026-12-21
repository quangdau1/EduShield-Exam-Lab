import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js";
import {
  getAuth,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import {
  getDatabase,
  ref,
  get,
  set,
  update,
  push,
  remove,
  onValue
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-database.js";

export const firebaseConfig = {
        apiKey: "AIzaSyA4WGe5Yj2RZekhSLVuOIWwcs4WARjQmpU",
        authDomain: "edushield-lab.firebaseapp.com",
        databaseURL: "https://edushield-lab-default-rtdb.asia-southeast1.firebasedatabase.app",
        projectId: "edushield-lab",
        storageBucket: "edushield-lab.firebasestorage.app",
        messagingSenderId: "835780357575",
        appId: "1:835780357575:web:6eb9a2941939de8b94fde2"
    };

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getDatabase(app);

export {
  ref, get, set, update, push, remove, onValue,
  signInWithEmailAndPassword, signOut, onAuthStateChanged
};

/**
 * Tao tai khoan Giao vien / Giam thi moi bang Secondary App
 * de khong lam dang xuat phien Quan tri vien dang thao tac.
 */
export async function provisionStaffAccount(email, password) {
  const secApp = initializeApp(firebaseConfig, "StaffProvision_" + Date.now());
  const secAuth = getAuth(secApp);
  try {
    try {
      const cred = await createUserWithEmailAndPassword(secAuth, email, password);
      const uid = cred.user.uid;
      await signOut(secAuth);
      return { uid, email: cred.user.email, linkedExisting: false };
    } catch (err) {
      if (err && err.code === "auth/email-already-in-use") {
        try {
          const cred2 = await signInWithEmailAndPassword(secAuth, email, password);
          const uid = cred2.user.uid;
          await signOut(secAuth);
          return { uid, email: cred2.user.email, linkedExisting: true };
        } catch {
          const e = new Error("Email nay da ton tai trong Firebase Auth nhung sai mat khau cu.");
          e.code = "auth/email-already-in-use-wrong-pass";
          throw e;
        }
      }
      throw err;
    }
  } finally {
    await deleteApp(secApp).catch(() => {});
  }
}
