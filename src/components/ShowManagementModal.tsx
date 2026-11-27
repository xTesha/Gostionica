import React, { useState, useMemo } from 'react';
import { db, OperationType, handleFirestoreError } from '../firebase';
import { doc, setDoc, deleteDoc, writeBatch } from 'firebase/firestore';
import { ShowConfig, SHOW_COLOR_PRESETS, Guest } from '../types';
import {
  Plus,
  Trash2,
  Edit3,
  ShieldAlert,
  Tv,
  X,
  Check,
  Search,
  Archive,
  ArchiveRestore,
  ArrowUp,
  ArrowDown
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

interface ShowManagementModalProps {
  onClose: () => void;
  shows: ShowConfig[];
  guests: Guest[];
  showToast: (message: string, type: 'success' | 'error' | 'info') => void;
}

function generateSlug(name: string, existingIds: Set<string>): string {
  const map: Record<string, string> = {
    č: 'c', ć: 'c', ž: 'z', š: 's', đ: 'dj',
    Č: 'c', Ć: 'c', Ž: 'z', Š: 's', Đ: 'dj'
  };
  const normalized = name
    .trim()
    .split('')
    .map((ch) => map[ch] || ch)
    .join('')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  const base = normalized && normalized !== 'all' ? normalized : `emisija_${Date.now()}`;
  let candidate = base;
  let counter = 2;
  while (existingIds.has(candidate) || candidate === 'all') {
    candidate = `${base}_${counter}`;
    counter++;
  }
  return candidate;
}

export default function ShowManagementModal({
  onClose,
  shows,
  guests,
  showToast
}: ShowManagementModalProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [showArchived, setShowArchived] = useState(true);
  const [isEditing, setIsEditing] = useState<string | null>(null); // show.id or "new"
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [colorKey, setColorKey] = useState<string>(SHOW_COLOR_PRESETS[0].key);
  const [error, setError] = useState('');
  const [actionLoading, setActionLoading] = useState(false);
  const [deleteConfirmShow, setDeleteConfirmShow] = useState<ShowConfig | null>(null);

  const selectedPreset = useMemo(
    () => SHOW_COLOR_PRESETS.find((p) => p.key === colorKey) || SHOW_COLOR_PRESETS[0],
    [colorKey]
  );

  const guestCountsByShow = useMemo(() => {
    const counts: Record<string, number> = {};
    guests.forEach((g) => {
      counts[g.showId] = (counts[g.showId] || 0) + 1;
    });
    return counts;
  }, [guests]);

  const filteredShows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return shows.filter((s) => {
      if (!showArchived && s.isArchived) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        (s.description || '').toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q)
      );
    });
  }, [shows, searchQuery, showArchived]);

  const activeCount = useMemo(() => shows.filter((s) => !s.isArchived).length, [shows]);
  const archivedCount = useMemo(() => shows.filter((s) => s.isArchived).length, [shows]);

  const handleStartNew = () => {
    setIsEditing('new');
    setName('');
    setDescription('');
    setColorKey(SHOW_COLOR_PRESETS[0].key);
    setError('');
  };

  const handleStartEdit = (show: ShowConfig) => {
    setIsEditing(show.id);
    setName(show.name);
    setDescription(show.description || '');
    setColorKey(show.color || SHOW_COLOR_PRESETS[0].key);
    setError('');
  };

  const handleCancel = () => {
    setIsEditing(null);
    setError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Unesite naziv emisije.');
      return;
    }

    const duplicate = shows.find(
      (s) => s.name.trim().toLowerCase() === trimmedName.toLowerCase() && s.id !== isEditing
    );
    if (duplicate) {
      setError(`Emisija sa nazivom "${trimmedName}" već postoji.`);
      return;
    }

    setActionLoading(true);
    try {
      if (isEditing === 'new') {
        const existingIds = new Set(shows.map((s) => s.id));
        const newId = generateSlug(trimmedName, existingIds);
        const maxOrder = shows.reduce((max, s) => Math.max(max, s.order ?? 0), -1);

        const newShow: ShowConfig = {
          id: newId,
          name: trimmedName,
          description: description.trim(),
          color: selectedPreset.key,
          bgClass: selectedPreset.bgClass,
          textClass: selectedPreset.textClass,
          borderClass: selectedPreset.borderClass,
          badgeClass: selectedPreset.badgeClass,
          order: maxOrder + 1,
          isArchived: false,
          createdAt: new Date().toISOString()
        };

        try {
          await setDoc(doc(db, 'shows', newId), newShow);
        } catch (dbErr) {
          handleFirestoreError(dbErr, OperationType.CREATE, `shows/${newId}`);
        }
        showToast(`Emisija "${trimmedName}" je uspešno dodata.`, 'success');
        setIsEditing(null);
      } else if (isEditing) {
        const existingShow = shows.find((s) => s.id === isEditing);
        if (!existingShow) {
          throw new Error('Emisija nije pronađena.');
        }

        const updatedShow: ShowConfig = {
          ...existingShow,
          name: trimmedName,
          description: description.trim(),
          color: selectedPreset.key,
          bgClass: selectedPreset.bgClass,
          textClass: selectedPreset.textClass,
          borderClass: selectedPreset.borderClass,
          badgeClass: selectedPreset.badgeClass
        };

        try {
          await setDoc(doc(db, 'shows', existingShow.id), updatedShow);
        } catch (dbErr) {
          handleFirestoreError(dbErr, OperationType.UPDATE, `shows/${existingShow.id}`);
        }
        showToast(`Izmene za emisiju "${trimmedName}" su sačuvane.`, 'success');
        setIsEditing(null);
      }
    } catch (err: any) {
      console.error('Error saving show:', err);
      setError(err.message || 'Došlo je do greške prilikom čuvanja emisije.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleToggleArchive = async (show: ShowConfig) => {
    setActionLoading(true);
    try {
      const updated: ShowConfig = {
        ...show,
        isArchived: !show.isArchived
      };
      await setDoc(doc(db, 'shows', show.id), updated);
      showToast(
        updated.isArchived
          ? `Emisija "${show.name}" je arhivirana (skrivena za nove unose).`
          : `Emisija "${show.name}" je ponovo aktivirana.`,
        'success'
      );
    } catch (err: any) {
      console.error('Error toggling show archive status:', err);
      showToast('Greška pri promeni statusa emisije.', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const handleMoveOrder = async (indexInFullList: number, direction: 'up' | 'down') => {
    const targetIndex = direction === 'up' ? indexInFullList - 1 : indexInFullList + 1;
    if (targetIndex < 0 || targetIndex >= shows.length) return;

    const reordered = [...shows];
    const [moved] = reordered.splice(indexInFullList, 1);
    reordered.splice(targetIndex, 0, moved);

    setActionLoading(true);
    try {
      const batch = writeBatch(db);
      reordered.forEach((s, idx) => {
        batch.set(doc(db, 'shows', s.id), { ...s, order: idx });
      });
      await batch.commit();
    } catch (err) {
      console.error('Error reordering shows:', err);
      showToast('Greška pri promeni redosleda emisija.', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const handleExecuteDelete = async () => {
    if (!deleteConfirmShow) return;
    const target = deleteConfirmShow;
    setDeleteConfirmShow(null);
    setActionLoading(true);
    try {
      try {
        await deleteDoc(doc(db, 'shows', target.id));
      } catch (dbErr) {
        handleFirestoreError(dbErr, OperationType.DELETE, `shows/${target.id}`);
      }
      if (isEditing === target.id) {
        setIsEditing(null);
      }
      showToast(`Emisija "${target.name}" je trajno obrisana.`, 'success');
    } catch (err: any) {
      console.error('Error deleting show:', err);
      showToast('Greška pri brisanju emisije.', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/70 backdrop-blur-xs">
      <motion.div
        initial={{ opacity: 0, scale: 0.97 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.97 }}
        className="relative w-full max-w-4xl bg-white dark:bg-zinc-900 rounded-lg shadow-2xl overflow-hidden border border-zinc-200 dark:border-zinc-800 flex flex-col max-h-[85vh]"
      >
        <div className="h-1.5 bg-red-600" />

        {/* Header */}
        <div className="px-6 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
          <div>
            <h3 className="text-lg font-serif font-black italic uppercase tracking-tighter text-zinc-950 dark:text-zinc-50">
              Upravljanje Emisijama
            </h3>
            <p className="text-[10px] uppercase font-bold text-zinc-400 dark:text-zinc-500 tracking-wider">
              Dodavanje, izmena, redosled i arhiviranje TV programa
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1 px-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded text-zinc-400 hover:text-zinc-800 dark:hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 flex flex-col lg:flex-row gap-6">
          {/* Shows List */}
          <div className="flex-1 space-y-4 text-left">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <span className="text-[10px] font-bold text-zinc-400 dark:text-zinc-500 uppercase tracking-widest">
                  Aktivne ({activeCount}){archivedCount > 0 ? ` • Arhivirane (${archivedCount})` : ''}
                </span>
                {archivedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowArchived(!showArchived)}
                    className="text-[10px] font-mono font-bold uppercase text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 underline cursor-pointer"
                  >
                    {showArchived ? 'Sakrij arhivirane' : 'Prikaži arhivirane'}
                  </button>
                )}
              </div>

              {isEditing !== 'new' && (
                <button
                  onClick={handleStartNew}
                  className="px-3 py-1 bg-zinc-950 dark:bg-zinc-50 text-white dark:text-zinc-950 text-[10px] font-mono font-bold uppercase tracking-wider rounded flex items-center gap-1 hover:opacity-90 transition-all cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Nova Emisija</span>
                </button>
              )}
            </div>

            {/* Search bar */}
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-zinc-400 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Pretraži emisije po nazivu ili opisu..."
                className="w-full pl-9 pr-8 py-2 bg-zinc-50/70 dark:bg-zinc-950/40 border border-zinc-200 dark:border-zinc-800 rounded text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:ring-1 focus:ring-zinc-900 dark:focus:ring-zinc-100"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  title="Obriši pretragu"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 rounded cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {filteredShows.length === 0 ? (
              <div className="p-8 text-center border border-zinc-200 dark:border-zinc-800 rounded bg-zinc-50/20 dark:bg-zinc-900/20 space-y-2">
                <p className="text-xs font-semibold text-zinc-500 dark:text-zinc-400">
                  Nema pronađenih emisija.
                </p>
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="text-[10px] font-mono font-bold uppercase tracking-wider text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                  >
                    Prikaži sve emisije
                  </button>
                )}
              </div>
            ) : (
              <div className="border border-zinc-200 dark:border-zinc-800 rounded divide-y divide-zinc-200 dark:divide-zinc-800 overflow-hidden bg-zinc-50/20 dark:bg-zinc-900/20">
                {filteredShows.map((show) => {
                  const fullIndex = shows.findIndex((s) => s.id === show.id);
                  const guestCount = guestCountsByShow[show.id] || 0;
                  const canReorder = !searchQuery.trim() && showArchived;

                  return (
                    <div
                      key={show.id}
                      className={`p-3.5 flex items-center justify-between gap-3 hover:bg-zinc-50 dark:hover:bg-zinc-800/40 transition-colors ${
                        show.isArchived ? 'opacity-60' : ''
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`inline-flex px-2 py-0.5 rounded text-[11px] font-bold ${show.badgeClass}`}>
                            {show.name}
                          </span>
                          <span className="text-[10px] font-mono text-zinc-400 dark:text-zinc-500">
                            {guestCount} {guestCount === 1 ? 'gost' : 'gostiju'}
                          </span>
                          {show.isArchived && (
                            <span className="text-[9px] font-mono font-bold uppercase px-1.5 py-0.5 rounded bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                              Arhivirana
                            </span>
                          )}
                        </div>
                        {show.description && (
                          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1 truncate">
                            {show.description}
                          </p>
                        )}
                      </div>

                      {/* Actions */}
                      <div className="flex items-center space-x-1 shrink-0">
                        {canReorder && (
                          <>
                            <button
                              type="button"
                              disabled={actionLoading || fullIndex <= 0}
                              onClick={() => handleMoveOrder(fullIndex, 'up')}
                              title="Pomeri gore"
                              className="p-1 px-1.5 border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={actionLoading || fullIndex >= shows.length - 1}
                              onClick={() => handleMoveOrder(fullIndex, 'down')}
                              title="Pomeri dole"
                              className="p-1 px-1.5 border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}

                        <button
                          type="button"
                          onClick={() => handleStartEdit(show)}
                          title="Izmeni emisiju"
                          className="p-1 px-1.5 border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded transition-colors cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          disabled={actionLoading}
                          onClick={() => handleToggleArchive(show)}
                          title={show.isArchived ? 'Vrati iz arhive' : 'Arhiviraj (sakrij za nove unose)'}
                          className="p-1 px-1.5 border border-zinc-200 dark:border-zinc-800 hover:border-amber-400 text-zinc-500 dark:text-zinc-400 hover:text-amber-600 dark:hover:text-amber-400 rounded transition-colors cursor-pointer"
                        >
                          {show.isArchived ? <ArchiveRestore className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                        </button>

                        <button
                          type="button"
                          disabled={actionLoading}
                          onClick={() => setDeleteConfirmShow(show)}
                          title="Trajno obriši emisiju"
                          className="p-1 px-1.5 border border-zinc-200 dark:border-zinc-800 hover:border-red-400 text-zinc-500 dark:text-zinc-400 hover:text-red-600 dark:hover:text-red-400 rounded transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Form Sidebar */}
          <AnimatePresence>
            {isEditing && (
              <motion.div
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 20 }}
                className="w-full lg:w-80 shrink-0 border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/60 p-5 rounded-lg h-fit space-y-4"
              >
                <div className="flex items-center justify-between pb-2 border-b border-zinc-200 dark:border-zinc-800">
                  <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-zinc-800 dark:text-zinc-100 flex items-center gap-1.5">
                    <Tv className="w-4 h-4 text-red-600 shrink-0" />
                    <span>{isEditing === 'new' ? 'Nova Emisija' : 'Izmena Emisije'}</span>
                  </h4>
                  <button
                    onClick={handleCancel}
                    className="text-zinc-400 hover:text-zinc-800 dark:hover:text-white hover:bg-zinc-200/50 dark:hover:bg-zinc-800 p-0.5 rounded cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {error && (
                  <div className="p-2.5 rounded bg-red-50 text-red-700 dark:bg-red-950/35 dark:text-red-300 border border-red-200 dark:border-red-900/50 text-xs flex items-start gap-2">
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-3.5 text-left">
                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-1">
                      Naziv emisije *
                    </label>
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="npr. Specijal"
                      className="w-full px-3 py-1.5 bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-zinc-900 dark:text-white rounded text-xs focus:outline-none focus:ring-1 focus:ring-zinc-950 dark:focus:ring-zinc-100"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-1">
                      Kratak opis
                    </label>
                    <textarea
                      rows={2}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Kratak opis formata emisije..."
                      className="w-full px-3 py-1.5 bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-zinc-900 dark:text-white rounded text-xs focus:outline-none focus:ring-1 focus:ring-zinc-950 dark:focus:ring-zinc-100 resize-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-1.5">
                      Boja bedža ({selectedPreset.label})
                    </label>
                    <div className="grid grid-cols-6 gap-2 p-2.5 bg-white dark:bg-zinc-950/40 border border-zinc-200 dark:border-zinc-800 rounded">
                      {SHOW_COLOR_PRESETS.map((preset) => {
                        const isSelected = preset.key === colorKey;
                        return (
                          <button
                            key={preset.key}
                            type="button"
                            onClick={() => setColorKey(preset.key)}
                            title={preset.label}
                            className={`w-7 h-7 rounded-full flex items-center justify-center transition-transform cursor-pointer ${preset.dotClass} ${
                              isSelected ? 'ring-2 ring-offset-2 ring-zinc-900 dark:ring-white dark:ring-offset-zinc-900 scale-110' : 'opacity-80 hover:opacity-100 hover:scale-105'
                            }`}
                          >
                            {isSelected && <Check className="w-3.5 h-3.5 text-white drop-shadow" />}
                          </button>
                        );
                      })}
                    </div>

                    {/* Live Badge Preview */}
                    <div className="mt-2.5 flex items-center gap-2">
                      <span className="text-[10px] text-zinc-400 uppercase font-bold">Izgled:</span>
                      <span className={`inline-flex px-2.5 py-0.5 rounded text-xs font-bold ${selectedPreset.badgeClass}`}>
                        {name.trim() || 'Naziv emisije'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 pt-2">
                    <button
                      type="button"
                      onClick={handleCancel}
                      className="flex-1 py-1.5 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-200 dark:hover:bg-zinc-800 font-mono font-bold text-[10px] uppercase tracking-wider text-zinc-600 dark:text-zinc-300 rounded transition-colors cursor-pointer text-center"
                    >
                      Otkaži
                    </button>
                    <button
                      type="submit"
                      disabled={actionLoading}
                      className="flex-1 py-1.5 bg-zinc-950 dark:bg-zinc-100 text-white dark:text-zinc-950 font-mono font-bold text-[10px] uppercase tracking-wider rounded hover:opacity-90 disabled:opacity-50 transition-all cursor-pointer text-center"
                    >
                      {actionLoading ? 'ČUVANJE...' : 'Sačuvaj'}
                    </button>
                  </div>
                </form>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Custom Delete Confirmation Modal */}
        <AnimatePresence>
          {deleteConfirmShow && (
            <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-zinc-950/60 backdrop-blur-xs">
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                className="w-full max-w-sm bg-white dark:bg-zinc-900 rounded-xl shadow-2xl border border-zinc-200 dark:border-zinc-800 overflow-hidden"
              >
                <div className="p-5">
                  <div className="flex items-center gap-2 text-red-600 mb-2">
                    <ShieldAlert className="w-5 h-5 shrink-0" />
                    <h4 className="text-sm font-bold text-zinc-950 dark:text-zinc-50 font-serif uppercase tracking-tight">
                      Brisanje emisije
                    </h4>
                  </div>
                  <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                    Da li ste sigurni da želite trajno da obrišete emisiju{' '}
                    <strong className="text-zinc-950 dark:text-white">"{deleteConfirmShow.name}"</strong>?
                  </p>
                  {(guestCountsByShow[deleteConfirmShow.id] || 0) > 0 && (
                    <div className="mt-3 p-2.5 rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-[11px] text-amber-800 dark:text-amber-300 leading-snug">
                      Ova emisija ima <strong>{guestCountsByShow[deleteConfirmShow.id]}</strong> upisanih gostiju. Ako želite da sačuvate njihov prikaz i naziv emisije u istoriji, preporučujemo opciju <strong>Arhiviraj</strong> umesto trajnog brisanja.
                    </div>
                  )}
                  <div className="mt-5 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setDeleteConfirmShow(null)}
                      className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-[10px] font-bold uppercase text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
                    >
                      Otkaži
                    </button>
                    <button
                      type="button"
                      onClick={handleExecuteDelete}
                      className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[10px] font-bold uppercase cursor-pointer"
                    >
                      Trajno obriši
                    </button>
                  </div>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}
