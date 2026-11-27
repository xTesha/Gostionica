import React, { useState, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  X, 
  Search, 
  Phone, 
  Copy, 
  Check, 
  User, 
  Briefcase, 
  Tv, 
  Calendar, 
  MessageSquare,
  BookOpen,
  Info,
  Plus,
  Trash2,
  Edit2,
  Save,
  ChevronLeft
} from 'lucide-react';
import { Guest, ShowId, ShowConfig, SHOWS, UserProfile } from '../types';
import { db } from '../firebase';
import { doc, updateDoc, setDoc } from 'firebase/firestore';

interface PhonebookModalProps {
  isOpen: boolean;
  onClose: () => void;
  guests: Guest[];
  userProfile?: UserProfile | null;
  showToast: (message: string, type: 'success' | 'error') => void;
  showsMap?: Record<string, ShowConfig>;
}

interface Contact {
  fullName: string;
  phoneNumbers: string[];
  occupations: string[];
  shows: string[];
  lastVisitedDate: string;
  lastTopic: string;
}



export default function PhonebookModal({ 
  isOpen, 
  onClose, 
  guests, 
  userProfile, 
  showToast,
  showsMap = SHOWS
}: PhonebookModalProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedLetter, setSelectedLetter] = useState<string | null>(null);
  const [copiedPhone, setCopiedPhone] = useState<string | null>(null);

  // Form editing state
  const [formState, setFormState] = useState<{
    originalName: string; // Empty string if adding new contact
    fullName: string;
    phoneNumbers: string[];
    occupations: string[];
  } | null>(null);

  const [isSaving, setIsSaving] = useState(false);
  const isAdmin = userProfile?.role === 'admin';

  // Group and deduplicate guests by name to create a clean directory
  const contacts = useMemo(() => {
    const grouped: Record<string, Guest[]> = {};
    
    guests.forEach(guest => {
      if (!guest.fullName || !guest.fullName.trim()) return;
      const key = guest.fullName.trim().toLowerCase();
      if (!grouped[key]) {
        grouped[key] = [];
      }
      grouped[key].push(guest);
    });

    const contactList: Contact[] = Object.values(grouped).map(group => {
      // Sort entries within group by date (descending) to get the latest info
      const sortedEntries = [...group].sort((a, b) => {
        const dateA = `${a.appointmentDate}T${a.appointmentTime || '00:00'}`;
        const dateB = `${b.appointmentDate}T${b.appointmentTime || '00:00'}`;
        return dateB.localeCompare(dateA);
      });

      const latest = sortedEntries[0];
      
      // Collect unique phone numbers
      const phoneNumbersSet = new Set<string>();
      sortedEntries.forEach(g => {
        if (g.contactPhone && g.contactPhone.trim()) {
          phoneNumbersSet.add(g.contactPhone.trim());
        }
      });
      const phoneNumbers = Array.from(phoneNumbersSet);

      // Collect unique occupations
      const occupationsSet = new Set<string>();
      sortedEntries.forEach(g => {
        if (g.occupation && g.occupation.trim()) {
          occupationsSet.add(g.occupation.trim());
        }
      });

      // Collect unique shows
      const showsSet = new Set<string>();
      sortedEntries.forEach(g => {
        if (g.showId) {
          showsSet.add(showsMap[g.showId]?.name || g.showId);
        }
      });

      return {
        fullName: latest.fullName.trim(),
        phoneNumbers: phoneNumbers,
        occupations: Array.from(occupationsSet),
        shows: Array.from(showsSet),
        lastVisitedDate: latest.appointmentDate,
        lastTopic: latest.topic || ''
      };
    });

    // Sort contacts alphabetically
    return contactList.sort((a, b) => a.fullName.localeCompare(b.fullName, 'sr-RS'));
  }, [guests, showsMap]);

  // Extract all available starting letters for letters filter
  const availableLetters = useMemo(() => {
    const letters = new Set<string>();
    contacts.forEach(c => {
      const firstLetter = c.fullName.charAt(0).toUpperCase();
      if (firstLetter && /[A-ZČĆĐŠŽa-zčćđšž]/.test(firstLetter)) {
        letters.add(firstLetter);
      }
    });
    return Array.from(letters).sort((a, b) => a.localeCompare(b, 'sr-RS'));
  }, [contacts]);

  // Filter contacts based on search query and selected letter
  const filteredContacts = useMemo(() => {
    return contacts.filter(contact => {
      const query = searchQuery.toLowerCase().trim();
      
      // Match letter filter if selected
      if (selectedLetter) {
        const firstLetter = contact.fullName.charAt(0).toUpperCase();
        if (firstLetter !== selectedLetter) return false;
      }

      // Match search query if exists
      if (query) {
        const matchesName = contact.fullName.toLowerCase().includes(query);
        const matchesPhone = contact.phoneNumbers.some(p => p.toLowerCase().includes(query));
        const matchesOcc = contact.occupations.some(o => o.toLowerCase().includes(query));
        const matchesTopic = contact.lastTopic.toLowerCase().includes(query);
        const matchesShow = contact.shows.some(s => s.toLowerCase().includes(query));
        
        return matchesName || matchesPhone || matchesOcc || matchesTopic || matchesShow;
      }

      return true;
    });
  }, [contacts, searchQuery, selectedLetter]);

  const handleCopyPhone = (phone: string) => {
    navigator.clipboard.writeText(phone);
    setCopiedPhone(phone);
    setTimeout(() => {
      setCopiedPhone(null);
    }, 2000);
  };

  const formatDate = (dateStr: string) => {
    try {
      const date = new Date(dateStr);
      if (isNaN(date.getTime())) {
        // Fallback Serbian date format parse
        const parts = dateStr.split('-');
        if (parts.length === 3) {
          return `${parts[2]}.${parts[1]}.${parts[0]}.`;
        }
        return dateStr;
      }
      return date.toLocaleDateString('sr-RS', { day: '2-digit', month: '2-digit', year: 'numeric' }) + '.';
    } catch {
      return dateStr;
    }
  };

  const handleSaveContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formState || isSaving) return;

    if (!formState.fullName.trim()) {
      showToast('Ime i prezime gosta je obavezno.', 'error');
      return;
    }

    setIsSaving(true);
    try {
      const cleanPhones = formState.phoneNumbers
        .map(p => p.trim())
        .filter(p => p !== '');

      const cleanOccs = formState.occupations
        .map(o => o.trim())
        .filter(o => o !== '')
        .join(', ');

      const phoneString = cleanPhones.join(', ');

      if (formState.originalName) {
        // --- EDITING EXISTING CONTACT ---
        // Find all guest documents with the original full name
        const matchingGuests = guests.filter(
          g => g.fullName.trim().toLowerCase() === formState.originalName.trim().toLowerCase()
        );

        if (matchingGuests.length > 0) {
          const updatePromises = matchingGuests.map(async (guest) => {
            const guestDocRef = doc(db, 'guests', guest.id);
            await updateDoc(guestDocRef, {
              fullName: formState.fullName.trim(),
              contactPhone: phoneString,
              occupation: cleanOccs,
              updatedByUid: userProfile?.uid || '',
              updatedByEmail: userProfile?.email || '',
              updatedByName: userProfile?.displayName || 'Administrator',
              updatedAt: new Date().toISOString()
            });
          });

          await Promise.all(updatePromises);
          showToast(`Kontakt "${formState.fullName}" je uspešno ažuriran na svim gostovanjima (${matchingGuests.length}).`, 'success');
        } else {
          showToast('Nije pronađen nijedan istorijski zapis o ovom gostu za izmenu.', 'error');
        }
      } else {
        // --- ADDING BRAND NEW CONTACT ---
        const newDocId = `guest_${Date.now()}`;
        const newGuest: Omit<Guest, 'id'> = {
          fullName: formState.fullName.trim(),
          occupation: cleanOccs,
          contactPhone: phoneString,
          appointmentDate: new Date().toLocaleDateString('en-CA'),
          appointmentTime: '00:00',
          topic: 'Dodat direktno u imenik',
          status: 'potvrdjen',
          showId: Object.keys(showsMap)[0] || ShowId.BUDILNIK,
          createdByUid: userProfile?.uid || '',
          createdByEmail: userProfile?.email || '',
          createdByName: userProfile?.displayName || 'Administrator',
          createdAt: new Date().toISOString(),
          notes: 'Kreiran direktno iz administratorskog imenika gostiju.'
        };

        await setDoc(doc(db, 'guests', newDocId), newGuest);
        showToast(`Gost "${formState.fullName}" je uspešno kreiran i sačuvan u imenik.`, 'success');
      }

      setFormState(null);
    } catch (err) {
      console.error("Error saving contact:", err);
      showToast('Došlo je do greške prilikom čuvanja kontakta.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4">
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-zinc-950/70 backdrop-blur-xs"
          />

          {/* Modal Container */}
          <motion.div
            initial={{ scale: 0.96, y: 15, opacity: 0 }}
            animate={{ scale: 1, y: 0, opacity: 1 }}
            exit={{ scale: 0.96, y: 15, opacity: 0 }}
            className="relative w-full max-w-4xl h-full sm:h-[85vh] bg-white dark:bg-zinc-900 border-0 sm:border border-zinc-200 dark:border-zinc-880 rounded-none sm:rounded-xl shadow-2xl overflow-hidden z-10 flex flex-col"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 shrink-0">
              <div className="flex items-center space-x-3">
                <span className="p-2 bg-red-100 dark:bg-red-950/40 text-red-700 dark:text-red-400 rounded-lg">
                  <BookOpen className="w-5 h-5" />
                </span>
                <div>
                  <h3 className="text-sm font-black italic uppercase tracking-widest font-mono text-zinc-900 dark:text-white">
                    TELEFONSKI IMENIK GOSTIJU
                  </h3>
                  <p className="text-[10px] text-zinc-500 uppercase font-bold tracking-wider">
                    {formState 
                      ? (formState.originalName ? 'Izmena postojećeg kontakta' : 'Dodavanje novog kontakta u bazu')
                      : 'Deduplikovan i grupisan imenik sa jedinstvenim kontaktima'
                    }
                  </p>
                </div>
              </div>
              <button
                onClick={onClose}
                className="p-1.5 text-zinc-400 hover:text-zinc-650 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg transition-all cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Content view switch: Form vs List */}
            {formState ? (
              // --- CONTACT EDIT/ADD FORM VIEW ---
              <form onSubmit={handleSaveContact} className="flex-1 flex flex-col overflow-hidden">
                <div className="flex-1 overflow-y-auto p-6 space-y-6">
                  <div className="bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-850 p-4 rounded-xl text-xs space-y-1 text-zinc-600 dark:text-zinc-400 font-medium">
                    <p className="font-bold text-zinc-800 dark:text-zinc-200">
                      ℹ️ Napomena za Administratorsko uređivanje:
                    </p>
                    {formState.originalName ? (
                      <p>
                        Uređivanjem imena, telefona ili zanimanja automatski se menjaju podaci na **svim gostovanjima** ovog gosta u bazi. Time se istorija čisti od duplih formata brojeva i grešaka.
                      </p>
                    ) : (
                      <p>
                        Kreiranjem novog gosta ovde, on će se pojaviti u imeniku sa statusom predloženog gosta, spreman za brzu selekciju kada se bude zakazivao za neku emisiju.
                      </p>
                    )}
                  </div>

                  {/* Name field */}
                  <div className="space-y-1.5">
                    <label className="block text-[10px] font-mono font-bold uppercase tracking-widest text-zinc-500 dark:text-zinc-400">
                      Ime i prezime gosta *
                    </label>
                    <input
                      type="text"
                      value={formState.fullName}
                      onChange={(e) => setFormState({ ...formState, fullName: e.target.value })}
                      placeholder="Npr. Milorad Dodik"
                      className="w-full px-3 py-2 bg-white dark:bg-zinc-950 text-xs text-zinc-900 dark:text-zinc-100 rounded-lg border border-zinc-200 dark:border-zinc-800 focus:outline-none focus:ring-1 focus:ring-zinc-900 dark:focus:ring-white font-medium"
                      required
                    />
                  </div>

                  {/* Occupation field */}
                  <div className="space-y-1.5">
                    <label className="block text-[10px] font-mono font-bold uppercase tracking-widest text-zinc-500 dark:text-zinc-400">
                      Zanimanje / Funkcija (može više, odvojeno zarezom)
                    </label>
                    <input
                      type="text"
                      value={formState.occupations.join(', ')}
                      onChange={(e) => setFormState({ 
                        ...formState, 
                        occupations: e.target.value.split(',').map(o => o.trim()) 
                      })}
                      placeholder="Npr. Političar, Profesor, Analitičar"
                      className="w-full px-3 py-2 bg-white dark:bg-zinc-950 text-xs text-zinc-900 dark:text-zinc-100 rounded-lg border border-zinc-200 dark:border-zinc-800 focus:outline-none focus:ring-1 focus:ring-zinc-900 dark:focus:ring-white font-medium"
                    />
                  </div>

                  {/* Phone Numbers array */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <label className="block text-[10px] font-mono font-bold uppercase tracking-widest text-zinc-500 dark:text-zinc-400">
                        Brojevi telefona gosta
                      </label>
                      <button
                        type="button"
                        onClick={() => setFormState({ 
                          ...formState, 
                          phoneNumbers: [...formState.phoneNumbers, ''] 
                        })}
                        className="text-[10px] font-mono font-bold uppercase tracking-wider text-red-600 dark:text-red-400 hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" /> Dodaj broj
                      </button>
                    </div>

                    {formState.phoneNumbers.length === 0 ? (
                      <div className="text-center py-4 border border-dashed border-zinc-200 dark:border-zinc-800 rounded-lg text-xs text-zinc-500 italic">
                        Trenutno nema unetih brojeva telefona. Kliknite na dugme iznad da dodate broj.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {formState.phoneNumbers.map((phone, idx) => (
                          <div key={idx} className="flex items-center gap-2">
                            <span className="text-[10px] font-mono font-bold text-zinc-400 min-w-[20px]">
                              #{idx + 1}
                            </span>
                            <input
                              type="text"
                              value={phone}
                              onChange={(e) => {
                                const newPhones = [...formState.phoneNumbers];
                                newPhones[idx] = e.target.value;
                                setFormState({ ...formState, phoneNumbers: newPhones });
                              }}
                              placeholder="Npr. 064123456 ili VIBER +38164..."
                              className="flex-1 px-3 py-2 bg-white dark:bg-zinc-950 text-xs text-zinc-900 dark:text-zinc-100 rounded-lg border border-zinc-200 dark:border-zinc-800 focus:outline-none focus:ring-1 focus:ring-zinc-900 dark:focus:ring-white font-mono font-bold"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const newPhones = formState.phoneNumbers.filter((_, i) => i !== idx);
                                setFormState({ ...formState, phoneNumbers: newPhones });
                              }}
                              className="p-2 bg-zinc-50 hover:bg-red-50 dark:bg-zinc-950 dark:hover:bg-red-950/20 text-zinc-400 hover:text-red-600 border border-zinc-200 dark:border-zinc-850 rounded-lg transition-colors cursor-pointer"
                              title="Obriši ovaj broj"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Form Footer Buttons */}
                <div className="px-6 py-4 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 shrink-0 flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setFormState(null)}
                    className="px-4 py-2 bg-white hover:bg-zinc-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-mono font-bold uppercase tracking-wider transition-colors cursor-pointer flex items-center gap-1.5"
                  >
                    <ChevronLeft className="w-4 h-4" /> Nazad
                  </button>

                  <button
                    type="submit"
                    disabled={isSaving}
                    className="px-5 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-mono font-bold uppercase tracking-wider transition-all cursor-pointer flex items-center gap-1.5 disabled:opacity-50 active:scale-95 shadow-md"
                  >
                    <Save className="w-4 h-4" />
                    {isSaving ? 'Čuvanje...' : 'Sačuvaj izmene'}
                  </button>
                </div>
              </form>
            ) : (
              // --- MAIN CONTACTS DIRECTORY LIST VIEW ---
              <>
                {/* Filter Section (Search and Letters) */}
                <div className="p-4 bg-zinc-50/50 dark:bg-zinc-900/30 border-b border-zinc-200 dark:border-zinc-800 shrink-0 space-y-3">
                  {/* Search Bar + Create Action for Admin */}
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-zinc-400">
                        <Search className="w-4 h-4" />
                      </span>
                      <input
                        type="text"
                        placeholder="Pretraži imenik po imenu gosta, telefonu, zanimanju, temi ili emisiji..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="w-full pl-10 pr-4 py-2 bg-white dark:bg-zinc-950 text-xs text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-650 rounded-lg border border-zinc-200 dark:border-zinc-800 focus:outline-none focus:ring-1 focus:ring-zinc-900 dark:focus:ring-white transition-all font-medium"
                      />
                      {searchQuery && (
                        <button
                          onClick={() => setSearchQuery('')}
                          className="absolute inset-y-0 right-0 pr-3 flex items-center text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                    {isAdmin && (
                      <button
                        onClick={() => setFormState({
                          originalName: '',
                          fullName: '',
                          phoneNumbers: [''],
                          occupations: []
                        })}
                        className="px-3 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-mono font-bold uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer shadow-xs whitespace-nowrap"
                        title="Dodaj novi kontakt u bazu"
                      >
                        <Plus className="w-4 h-4" />
                        Novi kontakt
                      </button>
                    )}
                  </div>

                  {/* Alphabet Quick Scroll/Filter */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-450 dark:text-zinc-500 mr-1">
                      Početno slovo:
                    </span>
                    <button
                      onClick={() => setSelectedLetter(null)}
                      className={`px-2 py-1 text-[10px] font-mono font-bold rounded-md border transition-all cursor-pointer ${
                        selectedLetter === null
                          ? 'bg-zinc-900 border-zinc-900 text-white dark:bg-white dark:border-white dark:text-zinc-950 shadow-xs'
                          : 'bg-white border-zinc-200 hover:bg-zinc-100 text-zinc-700 dark:bg-zinc-950 dark:border-zinc-850 dark:hover:bg-zinc-800 dark:text-zinc-400'
                      }`}
                    >
                      Sve
                    </button>
                    {availableLetters.map((letter) => (
                      <button
                        key={letter}
                        onClick={() => setSelectedLetter(letter)}
                        className={`min-w-[24px] h-6 px-1.5 text-[10px] font-mono font-bold rounded-md border transition-all cursor-pointer flex items-center justify-center ${
                          selectedLetter === letter
                            ? 'bg-zinc-900 border-zinc-900 text-white dark:bg-white dark:border-white dark:text-zinc-950 shadow-xs'
                            : 'bg-white border-zinc-200 hover:bg-zinc-100 text-zinc-700 dark:bg-zinc-950 dark:border-zinc-850 dark:hover:bg-zinc-800 dark:text-zinc-400'
                        }`}
                      >
                        {letter}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Main Scrollable Contacts Area */}
                <div className="flex-1 overflow-y-auto p-6 bg-zinc-50/20 dark:bg-zinc-950/10">
                  {filteredContacts.length === 0 ? (
                    <div className="h-64 flex flex-col items-center justify-center text-center p-6 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl shadow-xs">
                      <div className="p-3 bg-zinc-100 dark:bg-zinc-800 text-zinc-400 rounded-full mb-3">
                        <Search className="w-6 h-6" />
                      </div>
                      <h4 className="text-sm font-bold text-zinc-900 dark:text-white">Nema pronađenih kontakata</h4>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-sm mt-1">
                        {searchQuery || selectedLetter 
                          ? 'Pokušajte sa drugačijim kriterijumima pretrage ili izaberite drugo početno slovo.' 
                          : 'Trenutno nema upisanih gostiju sa telefonskim brojevima u bazi.'}
                      </p>
                      {(searchQuery || selectedLetter) && (
                        <button
                          onClick={() => {
                            setSearchQuery('');
                            setSelectedLetter(null);
                          }}
                          className="mt-4 px-3 py-1.5 bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 text-xs font-mono font-bold uppercase tracking-wider rounded-lg hover:opacity-90 active:scale-95 transition-all cursor-pointer"
                        >
                          Resetuj filtere
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {filteredContacts.map((contact, idx) => {
                        const firstLetter = contact.fullName.charAt(0).toUpperCase();
                        return (
                          <motion.div
                            key={contact.fullName}
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.15, delay: Math.min(idx * 0.02, 0.2) }}
                            className="bg-white dark:bg-zinc-900 p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 shadow-xs flex flex-col justify-between hover:border-zinc-350 dark:hover:border-zinc-700 transition-all text-left group"
                          >
                            {/* Top: Contact Info */}
                            <div className="space-y-3">
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-3">
                                  <div className="w-10 h-10 rounded-full bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 flex items-center justify-center font-black text-sm select-none border border-zinc-200 dark:border-zinc-700 shrink-0">
                                    {firstLetter}
                                  </div>
                                  <div className="min-w-0">
                                    <h4 className="text-sm font-black text-zinc-950 dark:text-white leading-tight group-hover:text-red-600 dark:group-hover:text-red-400 transition-colors">
                                      {contact.fullName}
                                    </h4>
                                    <div className="flex flex-wrap gap-1 mt-1">
                                      {contact.occupations.map((occ, i) => (
                                        <span 
                                          key={i} 
                                          className="inline-flex items-center gap-1 text-[9px] font-bold uppercase tracking-wider bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 px-1.5 py-0.5 rounded"
                                        >
                                          <Briefcase className="w-2.5 h-2.5 shrink-0" />
                                          {occ}
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                </div>

                                {/* Edit Button for Admin only */}
                                {isAdmin && (
                                  <button
                                    onClick={() => setFormState({
                                      originalName: contact.fullName,
                                      fullName: contact.fullName,
                                      phoneNumbers: contact.phoneNumbers.length > 0 ? [...contact.phoneNumbers] : [''],
                                      occupations: [...contact.occupations]
                                    })}
                                    className="p-1.5 text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 border border-transparent hover:border-zinc-200 dark:hover:border-zinc-700 rounded-lg transition-all cursor-pointer shrink-0"
                                    title="Izmeni kontakt"
                                  >
                                    <Edit2 className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
                                  </button>
                                )}
                              </div>

                              {/* Detail fields */}
                              <div className="space-y-2 border-t border-zinc-100 dark:border-zinc-800/80 pt-3 text-[11px] font-medium text-zinc-600 dark:text-zinc-450">
                                {contact.lastTopic && (
                                  <div className="flex items-start gap-1.5">
                                    <MessageSquare className="w-3.5 h-3.5 text-zinc-400 mt-0.5 shrink-0" />
                                    <span className="italic leading-normal line-clamp-2">
                                      "{contact.lastTopic}"
                                    </span>
                                  </div>
                                )}

                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[10px]">
                                  <div className="flex items-center gap-1 text-zinc-500">
                                    <Tv className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                                    <span className="font-bold uppercase tracking-wider">
                                      {contact.shows.join(', ')}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1 text-zinc-500">
                                    <Calendar className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                                    <span>
                                      Poslednje: <strong className="font-mono text-zinc-700 dark:text-zinc-300">{formatDate(contact.lastVisitedDate)}</strong>
                                    </span>
                                  </div>
                                </div>
                              </div>
                            </div>

                            {/* Bottom: Contact Numbers with Action CTA */}
                            <div className="mt-4 pt-3 border-t border-zinc-100 dark:border-zinc-800/80 space-y-2 shrink-0">
                              {contact.phoneNumbers.length === 0 ? (
                                <div className="text-[10px] font-mono text-zinc-400 italic">
                                  Bez unetog broja telefona
                                </div>
                              ) : (
                                contact.phoneNumbers.map((phone, i) => (
                                  <div 
                                    key={i}
                                    className="flex items-center justify-between p-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-850 gap-2 font-mono text-xs font-bold text-zinc-900 dark:text-white"
                                  >
                                    <span className="truncate flex items-center gap-1.5 pl-1">
                                      <Phone className="w-3 h-3 text-emerald-500" />
                                      {phone}
                                    </span>
                                    
                                    <div className="flex items-center gap-1 shrink-0">
                                      {/* Direct calling link */}
                                      <a
                                        href={`tel:${phone.replace(/[^0-9+]/g, '')}`}
                                        className="p-1.5 rounded-md hover:bg-emerald-100 dark:hover:bg-emerald-950/40 text-emerald-600 dark:text-emerald-450 transition-colors cursor-pointer"
                                        title={`Pozovi ${contact.fullName}`}
                                      >
                                        <Phone className="w-3.5 h-3.5" />
                                      </a>

                                      {/* Copy number button */}
                                      <button
                                        onClick={() => handleCopyPhone(phone)}
                                        className="p-1.5 rounded-md hover:bg-zinc-200 dark:hover:bg-zinc-800 text-zinc-650 dark:text-zinc-400 transition-colors cursor-pointer relative"
                                        title="Kopiraj broj"
                                      >
                                        {copiedPhone === phone ? (
                                          <Check className="w-3.5 h-3.5 text-emerald-650" />
                                        ) : (
                                          <Copy className="w-3.5 h-3.5" />
                                        )}
                                      </button>
                                    </div>
                                  </div>
                                ))
                              )}
                            </div>
                          </motion.div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Footer Summary Stats */}
                <div className="px-6 py-3.5 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 shrink-0 flex items-center justify-between text-[11px] font-medium text-zinc-550 dark:text-zinc-400">
                  <div className="flex items-center gap-1.5">
                    <Info className="w-3.5 h-3.5 text-zinc-450 shrink-0" />
                    <span>
                      Ukupno: <strong>{contacts.length}</strong> {contacts.length === 1 ? 'jedinstven kontakt' : contacts.length > 1 && contacts.length < 5 ? 'jedinstvena kontakta' : 'jedinstvenih kontakata'}
                    </span>
                    {filteredContacts.length !== contacts.length && (
                      <span>
                        (Prikazano: <strong className="font-mono text-zinc-900 dark:text-white">{filteredContacts.length}</strong>)
                      </span>
                    )}
                  </div>
                  <span className="hidden sm:inline font-mono font-bold uppercase tracking-widest text-[9px] text-zinc-400">
                    Gostionica Imenik v1.1
                  </span>
                </div>
              </>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
