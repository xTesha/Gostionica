import React, { useState } from 'react';
import { motion } from 'motion/react';
import { auth, db, OperationType, handleFirestoreError } from '../firebase';
import { signInWithEmailAndPassword } from 'firebase/auth';
import { doc, setDoc, getDoc, collection, query, where, getDocs } from 'firebase/firestore';
import { ShowId, UserProfile } from '../types';
import { X, Lock, Mail, ShieldAlert } from 'lucide-react';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAuthSuccess: (profile: UserProfile) => void;
  isForceAuth?: boolean;
}

export default function AuthModal({ isOpen, onClose, onAuthSuccess, isForceAuth = false }: AuthModalProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  if (!isOpen) return null;

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      // Standard user login (email/password) using complete-removal custom credentials
      const targetEmail = email.trim().toLowerCase();
      let querySnapshot;
      try {
        const usersRef = collection(db, 'users');
        const q = query(usersRef, where('email', '==', targetEmail));
        querySnapshot = await getDocs(q);
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, 'users');
      }

      if (querySnapshot && !querySnapshot.empty) {
        const userDoc = querySnapshot.docs[0];
        const profileData = userDoc.data() as UserProfile;

        if (profileData.isDeleted) {
          throw new Error('Vaš nalog je deaktiviran od strane administratora.');
        }

        if (profileData.password && profileData.password !== password) {
          throw new Error('Netačan email ili lozinka.');
        }

        // Save the editor session in localStorage
        localStorage.setItem('editor_session', JSON.stringify(profileData));

        onAuthSuccess(profileData);
        onClose();
      } else {
        // Fallback to standard Firebase Auth
        try {
          const credentials = await signInWithEmailAndPassword(auth, email.trim(), password);
          const user = credentials.user;

          let userDoc;
          try {
            userDoc = await getDoc(doc(db, 'users', user.uid));
          } catch (err) {
            handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
          }

          if (userDoc && userDoc.exists()) {
            const profileData = userDoc.data() as UserProfile;
            localStorage.setItem('editor_session', JSON.stringify(profileData));
            onAuthSuccess(profileData);
            onClose();
          } else {
            const fallbackProfile: UserProfile = {
              uid: user.uid,
              email: user.email || '',
              displayName: user.displayName || user.email?.split('@')[0] || 'Urednik',
              role: 'editor',
              assignedShow: ShowId.PRVE_INFO,
              password: password,
              createdAt: new Date().toISOString()
            };
            await setDoc(doc(db, 'users', user.uid), fallbackProfile);
            localStorage.setItem('editor_session', JSON.stringify(fallbackProfile));
            onAuthSuccess(fallbackProfile);
            onClose();
          }
        } catch (firebaseAuthErr) {
          throw new Error('Netačan email ili lozinka.');
        }
      }
    } catch (err: any) {
      console.error(err);
      let localizedError = 'Došlo je do greške prilikom prijave.';
      if (err.code === 'auth/wrong-password' || err.code === 'auth/invalid-credential' || err.code === 'auth/user-not-found') {
        localizedError = 'Netačan email ili lozinka.';
      } else if (err.code === 'auth/invalid-email') {
        localizedError = 'Nevažeći format email adrese.';
      } else if (err.message) {
        localizedError = err.message;
      }
      setError(localizedError);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={isForceAuth ? "w-full flex justify-center" : "fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/70 backdrop-blur-xs"}>
      <motion.div
        initial={{ opacity: 0, scale: 0.97 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.97 }}
        className="relative w-full max-w-md bg-white dark:bg-zinc-900 rounded-lg shadow-xl overflow-hidden border border-zinc-200 dark:border-zinc-800"
      >
        {/* Header decoration */}
        <div className="h-1.5 bg-red-600" />

        <div className="p-6">
          {!isForceAuth && (
            <button
              onClick={onClose}
              className="absolute top-4 right-4 p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer animate-none"
            >
              <X className="w-5 h-5" />
            </button>
          )}

          <div className="mb-6 text-center">
            <h2 className="text-2xl font-serif font-black italic uppercase tracking-tighter text-zinc-950 dark:text-zinc-50">
              Urednički Pristup
            </h2>
            <p className="mt-1 text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              Prijavite se kako biste koordinirali gostovanja
            </p>
          </div>

          {error && (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              className="mb-4 p-3 rounded bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-300 border border-red-200 dark:border-red-900/50 flex items-start gap-2.5 text-xs"
            >
              <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{error}</span>
            </motion.div>
          )}

          <form onSubmit={handleAuth} className="space-y-4">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-1.5">
                Vaša E-mail adresa
              </label>
              <div className="relative">
                <Mail className="absolute left-3.5 top-3 w-4 h-4 text-zinc-400" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="urednik@tvstanica.com"
                  className="w-full pl-10 pr-4 py-2.5 bg-white dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 rounded focus:outline-none focus:ring-1 focus:ring-zinc-900 focus:border-zinc-900 dark:focus:ring-white dark:focus:border-white text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-1.5">
                Lozinka
              </label>
              <div className="relative">
                <Lock className="absolute left-3.5 top-3 w-4 h-4 text-zinc-400" />
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-10 pr-4 py-2.5 bg-white dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 rounded focus:outline-none focus:ring-1 focus:ring-zinc-900 focus:border-zinc-900 dark:focus:ring-white dark:focus:border-white text-xs"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 mt-2 bg-zinc-900 dark:bg-zinc-100 dark:text-zinc-900 border border-zinc-900 dark:border-white text-white font-mono font-bold text-xs uppercase tracking-widest rounded hover:bg-zinc-800 dark:hover:bg-zinc-200 transition-colors disabled:opacity-50 cursor-pointer"
            >
              {loading ? 'SLANJE...' : 'PRIJAVI SE'}
            </button>
          </form>

        </div>
      </motion.div>
    </div>
  );
}
