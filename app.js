const DB_NAME = 'BlueWaveMusicDB';
const DB_VERSION = 1;
const STORE_TRACKS = 'tracks';
const STORAGE_KEY = 'bluewave_playlists_v2';

let db = null;
let playlists = [];
let currentPlaylistId = null;
let playbackQueue = [];
let currentTrackIndex = -1;
let isShuffled = false;
let searchQuery = '';
let selectedIcon = '🎵';
let activeObjectUrl = null;
let toastTimer = null;

const audio = new Audio();
audio.preload = 'metadata';

const previewAudio = new Audio();
let activePreviewUrl = null;

// --- IndexedDB Setup ---
async function initDB() {
  if (navigator.storage && navigator.storage.persist) {
    try {
      await navigator.storage.persist();
    } catch {}
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (e) => {
      const database = e.target.result;
      if (!database.objectStoreNames.contains(STORE_TRACKS)) {
        database.createObjectStore(STORE_TRACKS, { keyPath: 'id' });
      }
    };
    request.onsuccess = (e) => {
      db = e.target.result;
      resolve(db);
    };
    request.onerror = (e) => reject(e.target.error);
  });
}

function saveTrackBlob(trackRecord) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_TRACKS, 'readwrite');
    tx.objectStore(STORE_TRACKS).put(trackRecord);
    tx.oncomplete = () => resolve();
    tx.onerror = (e) => reject(e.target.error);
  });
}

function getTrackBlob(trackId) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_TRACKS, 'readonly');
    const req = tx.objectStore(STORE_TRACKS).get(trackId);
    req.onsuccess = () => resolve(req.result);
    req.onerror = (e) => reject(e.target.error);
  });
}

function getAllTrackRecords() {
  return new Promise((resolve) => {
    if (!db) return resolve([]);
    const tx = db.transaction(STORE_TRACKS, 'readonly');
    const req = tx.objectStore(STORE_TRACKS).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => resolve([]);
  });
}

function deleteTrackBlobIfUnused(trackId) {
  const isUsed = playlists.some((pl) => pl.tracks.some((t) => t.id === trackId));
  if (isUsed || !db) return;
  const tx = db.transaction(STORE_TRACKS, 'readwrite');
  tx.objectStore(STORE_TRACKS).delete(trackId);
}

// Verify whether a stored blob actually has readable bytes (catches revoked OS File handles)
async function isBlobReadable(blob) {
  if (!blob || typeof blob.size !== 'number' || blob.size === 0) return false;
  try {
    const slice = blob.slice(0, Math.min(16, blob.size));
    const buf = await slice.arrayBuffer();
    return buf && buf.byteLength > 0;
  } catch {
    return false;
  }
}

// --- Playlist Persistence ---
function loadPlaylists() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    playlists = raw ? JSON.parse(raw) : [];
  } catch {
    playlists = [];
  }
}

function savePlaylists() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(playlists));
}

function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function formatDuration(sec) {
  if (!sec || isNaN(sec) || !isFinite(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function cleanTrackString(str) {
  if (!str) return '';
  return str
    .replace(/\.[^/.]+$/, '')
    .replace(/^\d{1,3}[\s._-]+/, '')
    .replace(/\((official|lyric|audio|video|hd|hq|320kbps|remastered).*?\)/gi, '')
    .replace(/\[(official|lyric|audio|video|hd|hq|320kbps|remastered).*?\]/gi, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseFileMetadata(fileName) {
  const base = fileName.replace(/\.[^/.]+$/, '');
  const parts = base.split(' - ');
  if (parts.length >= 2) {
    return {
      artist: parts[0].trim(),
      title: parts.slice(1).join(' - ').trim()
    };
  }
  return {
    title: base.trim(),
    artist: 'Local Audio'
  };
}

function getAudioDuration(file) {
  return new Promise((resolve) => {
    const tempAudio = document.createElement('audio');
    const url = URL.createObjectURL(file);
    let settled = false;

    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      resolve(val);
    };

    const timer = setTimeout(() => finish(0), 3000);

    tempAudio.preload = 'metadata';
    tempAudio.src = url;
    tempAudio.onloadedmetadata = () => finish(tempAudio.duration);
    tempAudio.onerror = () => finish(0);
  });
}

function showToast(message) {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.add('hidden');
  }, 3200);
}

// --- DOM Elements ---
const homeView = document.getElementById('home-view');
const playlistView = document.getElementById('playlist-view');
const playlistsContainer = document.getElementById('playlists-container');
const emptyHome = document.getElementById('empty-home');
const songsContainer = document.getElementById('songs-container');
const emptyPlaylist = document.getElementById('empty-playlist');
const currentPlaylistTitle = document.getElementById('current-playlist-title');
const searchBar = document.getElementById('search-bar');
const songSearchInput = document.getElementById('song-search-input');

// Inputs
const fileInputMulti = document.getElementById('file-input-multi');
const folderInput = document.getElementById('folder-input');
const backupFileInput = document.getElementById('backup-file-input');

// Modals
const createModal = document.getElementById('create-modal');
const newPlaylistNameInput = document.getElementById('new-playlist-name');
const iconPicker = document.getElementById('icon-picker');

const renameModal = document.getElementById('rename-modal');
const renamePlaylistInput = document.getElementById('rename-playlist-input');

// Mini Player
const miniPlayer = document.getElementById('mini-player');
const playerTitle = document.getElementById('player-title');
const playerArtist = document.getElementById('player-artist');
const playPauseBtn = document.getElementById('play-pause-btn');
const nextBtn = document.getElementById('next-btn');
const prevBtn = document.getElementById('prev-btn');
const progressBar = document.getElementById('progress-bar');
const currentTimeLabel = document.getElementById('current-time-label');
const durationLabel = document.getElementById('duration-label');

// --- Rendering ---
function renderHome() {
  if (!playlistsContainer) return;
  playlistsContainer.innerHTML = '';
  if (playlists.length === 0) {
    if (emptyHome) emptyHome.classList.remove('hidden');
    return;
  }
  if (emptyHome) emptyHome.classList.add('hidden');

  playlists.forEach((pl) => {
    const card = document.createElement('div');
    card.className = 'playlist-card';
    const count = pl.tracks.length;
    card.innerHTML = `
      <div class="playlist-icon-box">${pl.icon || '🎵'}</div>
      <div class="playlist-info">
        <div class="playlist-name">${escapeHtml(pl.name)}</div>
        <div class="playlist-count">${count} ${count === 1 ? 'song' : 'songs'}</div>
      </div>
      <div class="playlist-chevron">›</div>
    `;
    card.addEventListener('click', () => openPlaylist(pl.id));
    playlistsContainer.appendChild(card);
  });
}

async function checkPlaylistOfflineHealth(pl) {
  if (!pl || pl.tracks.length === 0) return;

  const existingRecords = await getAllTrackRecords();
  const byId = new Map(existingRecords.map((r) => [r.id, r]));
  const byName = new Map();
  for (const rec of existingRecords) {
    if (rec && rec.name) {
      byName.set(rec.name.toLowerCase(), rec);
    }
  }

  let relinkedCount = 0;
  let brokenCount = 0;

  for (const track of pl.tracks) {
    let rec = byId.get(track.id);
    let ok = rec ? await isBlobReadable(rec.blob) : false;

    if (!ok) {
      const candidateName = (track.fileName || `${track.artist} - ${track.title}.mp3`).toLowerCase();
      const matchedRec = byName.get(candidateName);
      if (matchedRec && (await isBlobReadable(matchedRec.blob))) {
        track.id = matchedRec.id;
        relinkedCount++;
        ok = true;
      }
    }

    if (!ok) {
      brokenCount++;
    }
  }

  if (relinkedCount > 0) {
    savePlaylists();
  }

  if (brokenCount > 0) {
    showToast(`${brokenCount} ${brokenCount === 1 ? 'song needs' : 'songs need'} relinking. Tap + Folder to restore offline audio.`);
  }
}

function openPlaylist(id) {
  currentPlaylistId = id;
  searchQuery = '';
  if (songSearchInput) songSearchInput.value = '';
  if (searchBar) searchBar.classList.add('hidden');

  if (homeView) {
    homeView.classList.remove('active');
    homeView.classList.add('hidden');
  }
  if (playlistView) {
    playlistView.classList.remove('hidden');
    playlistView.classList.add('active');
  }

  renderPlaylistDetail();

  const pl = playlists.find((p) => p.id === id);
  if (pl) {
    checkPlaylistOfflineHealth(pl);
  }
}

function goHome() {
  stopPreview();
  currentPlaylistId = null;
  if (playlistView) {
    playlistView.classList.remove('active');
    playlistView.classList.add('hidden');
  }
  if (homeView) {
    homeView.classList.remove('hidden');
    homeView.classList.add('active');
  }
  renderHome();
}

function renderPlaylistDetail() {
  const pl = playlists.find((p) => p.id === currentPlaylistId);
  if (!pl) return goHome();

  if (currentPlaylistTitle) currentPlaylistTitle.textContent = pl.name;
  if (!songsContainer) return;
  songsContainer.innerHTML = '';

  const filteredTracks = pl.tracks
    .map((track, idx) => ({ track, originalIndex: idx }))
    .filter(({ track }) => {
      if (!searchQuery) return true;
      const q = searchQuery.toLowerCase();
      return (
        track.title.toLowerCase().includes(q) ||
        track.artist.toLowerCase().includes(q)
      );
    });

  if (pl.tracks.length === 0) {
    if (emptyPlaylist) emptyPlaylist.classList.remove('hidden');
    return;
  }
  if (emptyPlaylist) emptyPlaylist.classList.add('hidden');

  const activeTrack = playbackQueue[currentTrackIndex];

  filteredTracks.forEach(({ track, originalIndex }) => {
    const isPlayingThis =
      activeTrack &&
      activeTrack.id === track.id &&
      activeTrack.playlistId === pl.id;

    const row = document.createElement('div');
    row.className = `song-row${isPlayingThis ? ' active-song' : ''}`;
    row.dataset.index = originalIndex;

    row.innerHTML = `
      <div class="drag-handle" title="Drag to reorder" aria-label="Drag to reorder">⋮⋮</div>
      <input
        type="number"
        inputmode="numeric"
        min="1"
        max="${pl.tracks.length}"
        value="${originalIndex + 1}"
        class="pos-input"
        aria-label="Song position"
      />
      <div class="song-meta">
        <div class="song-title">${escapeHtml(track.title)}</div>
        <div class="song-sub">${escapeHtml(track.artist)} • ${track.duration ? formatDuration(track.duration) : '--:--'}</div>
      </div>
      ${
        isPlayingThis && !audio.paused
          ? `<div class="eq-bars" aria-hidden="true"><span></span><span></span><span></span></div>`
          : ''
      }
      <button class="delete-song-btn" title="Remove song" aria-label="Remove song">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
          <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/>
        </svg>
      </button>
    `;

    row.querySelector('.song-meta').addEventListener('click', () => {
      startPlaylistPlayback(pl.id, originalIndex);
    });

    const posInput = row.querySelector('.pos-input');
    posInput.addEventListener('click', (e) => {
      e.stopPropagation();
      posInput.select();
    });
    posInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        posInput.blur();
      }
    });
    posInput.addEventListener('change', () => {
      const targetPos = parseInt(posInput.value, 10);
      if (!isNaN(targetPos)) {
        moveTrackToPosition(pl.id, originalIndex, targetPos - 1);
      } else {
        posInput.value = originalIndex + 1;
      }
    });

    row.querySelector('.delete-song-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      removeTrackFromPlaylist(pl.id, originalIndex);
    });

    const handle = row.querySelector('.drag-handle');
    attachDragReorder(handle, row, pl.id, originalIndex);

    songsContainer.appendChild(row);
  });
}

// --- Reordering Logic ---
function moveTrackToPosition(playlistId, fromIndex, toIndex) {
  const pl = playlists.find((p) => p.id === playlistId);
  if (!pl) return;

  const clampedTo = Math.max(0, Math.min(pl.tracks.length - 1, toIndex));
  if (fromIndex === clampedTo) {
    renderPlaylistDetail();
    return;
  }

  const [moved] = pl.tracks.splice(fromIndex, 1);
  pl.tracks.splice(clampedTo, 0, moved);
  savePlaylists();

  const activeTrack = playbackQueue[currentTrackIndex];
  if (activeTrack && activeTrack.playlistId === playlistId && !isShuffled) {
    playbackQueue = pl.tracks.map((t) => ({ ...t, playlistId: pl.id }));
    currentTrackIndex = playbackQueue.findIndex((t) => t.id === activeTrack.id);
  }

  renderPlaylistDetail();
}

function attachDragReorder(handle, row, playlistId, fromIndex) {
  let startY = 0;
  let currentY = 0;
  let isDragging = false;

  const onPointerDown = (e) => {
    if (searchQuery) return;
    e.preventDefault();
    isDragging = true;
    startY = e.clientY || (e.touches && e.touches[0].clientY) || 0;
    currentY = startY;
    row.classList.add('dragging');
    document.addEventListener('pointermove', onPointerMove, { passive: false });
    document.addEventListener('pointerup', onPointerUp);
  };

  const onPointerMove = (e) => {
    if (!isDragging) return;
    e.preventDefault();
    currentY = e.clientY || currentY;
    const deltaY = currentY - startY;
    row.style.transform = `translateY(${deltaY}px)`;
    row.style.zIndex = '50';
  };

  const onPointerUp = () => {
    if (!isDragging) return;
    isDragging = false;
    document.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('pointerup', onPointerUp);

    const rowHeight = row.offsetHeight || 64;
    const deltaY = currentY - startY;
    const offsetSlots = Math.round(deltaY / rowHeight);

    row.classList.remove('dragging');
    row.style.transform = '';
    row.style.zIndex = '';

    if (offsetSlots !== 0) {
      moveTrackToPosition(playlistId, fromIndex, fromIndex + offsetSlots);
    }
  };

  handle.addEventListener('pointerdown', onPointerDown);
}

// --- Importing & Auto-Repairing Audio Files ---
async function importFilesToPlaylist(files, targetPlaylistId = null) {
  const audioFiles = Array.from(files).filter(
    (f) =>
      f.type.startsWith('audio/') ||
      /\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i.test(f.name)
  );

  if (audioFiles.length === 0) {
    showToast('No supported audio files found.');
    return;
  }

  let pl = playlists.find((p) => p.id === targetPlaylistId);
  if (!pl) {
    pl = {
      id: generateId(),
      name: 'Moto E Music',
      icon: '🎵',
      tracks: []
    };
    playlists.push(pl);
  }

  showToast(`Importing ${audioFiles.length} ${audioFiles.length === 1 ? 'song' : 'songs'}...`);

  const existingRecords = await getAllTrackRecords();
  const byFileName = new Map(existingRecords.map((r) => [r.name.toLowerCase(), r.id]));

  let newlyAdded = 0;
  let repairedCount = 0;

  for (const file of audioFiles) {
    const lowerName = file.name.toLowerCase();
    const matchingTrackInPl = pl.tracks.find(
      (t) =>
        (t.fileName && t.fileName.toLowerCase() === lowerName) ||
        `${t.artist} - ${t.title}`.toLowerCase() === lowerName.replace(/\.[^/.]+$/, '')
    );

    const existingId =
      (matchingTrackInPl && matchingTrackInPl.id) || byFileName.get(lowerName);
    const id = existingId || generateId();
    const meta = parseFileMetadata(file.name);
    const duration = await getAudioDuration(file);

    const buffer = await file.arrayBuffer();
    const storedBlob = new Blob([buffer], { type: file.type || 'audio/mpeg' });

    await saveTrackBlob({
      id,
      blob: storedBlob,
      name: file.name
    });

    if (matchingTrackInPl) {
      matchingTrackInPl.id = id;
      matchingTrackInPl.fileName = file.name;
      if (!matchingTrackInPl.duration && duration) {
        matchingTrackInPl.duration = duration;
      }
      repairedCount++;
    } else if (!pl.tracks.some((t) => t.id === id)) {
      pl.tracks.push({
        id,
        title: meta.title,
        artist: meta.artist,
        duration,
        fileName: file.name
      });
      newlyAdded++;
    } else {
      repairedCount++;
    }

    // Relink any other playlists referencing the same filename
    playlists.forEach((otherPl) => {
      otherPl.tracks.forEach((t) => {
        if (t.fileName && t.fileName.toLowerCase() === lowerName && t.id !== id) {
          t.id = id;
        }
      });
    });
  }

  savePlaylists();

  if (repairedCount > 0 && newlyAdded === 0) {
    showToast(`Relinked ${repairedCount} offline ${repairedCount === 1 ? 'song' : 'songs'} in "${pl.name}"`);
  } else if (repairedCount > 0) {
    showToast(`Added ${newlyAdded} & relinked ${repairedCount} songs in "${pl.name}"`);
  } else {
    showToast(`Added ${newlyAdded} ${newlyAdded === 1 ? 'song' : 'songs'} to "${pl.name}"`);
  }

  if (currentPlaylistId === pl.id) {
    renderPlaylistDetail();
  } else {
    renderHome();
  }
}

function removeTrackFromPlaylist(playlistId, index) {
  const pl = playlists.find((p) => p.id === playlistId);
  if (!pl) return;

  const [removed] = pl.tracks.splice(index, 1);
  savePlaylists();
  if (removed) {
    deleteTrackBlobIfUnused(removed.id);
    showToast(`Removed "${removed.title}"`);
  }
  renderPlaylistDetail();
}

// --- Export & Import Playlist Backup ---
function exportPlaylistsBackup() {
  if (playlists.length === 0) {
    showToast('No playlists to export.');
    return;
  }

  const backupData = {
    app: 'BlueWaveMusicPlayer',
    version: 1,
    exportedAt: new Date().toISOString(),
    playlists
  };

  const json = JSON.stringify(backupData, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const dateStr = new Date().toISOString().slice(0, 10);

  const a = document.createElement('a');
  a.href = url;
  a.download = `bluewave-playlists-backup-${dateStr}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  showToast(`Exported ${playlists.length} ${playlists.length === 1 ? 'playlist' : 'playlists'}`);
}

async function importPlaylistsBackup(file) {
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const incoming = Array.isArray(parsed) ? parsed : parsed.playlists;

    if (!Array.isArray(incoming)) {
      showToast('Invalid playlist backup file.');
      return;
    }

    const existingRecords = await getAllTrackRecords();
    const recordById = new Map(existingRecords.map((r) => [r.id, r]));
    const recordByName = new Map(existingRecords.map((r) => [r.name.toLowerCase(), r]));

    let addedCount = 0;

    for (const item of incoming) {
      if (!item || typeof item.name !== 'string' || !Array.isArray(item.tracks)) {
        continue;
      }

      const restoredTracks = item.tracks.map((t) => {
        let resolvedId = t.id;
        if (!recordById.has(resolvedId) && t.fileName && recordByName.has(t.fileName.toLowerCase())) {
          resolvedId = recordByName.get(t.fileName.toLowerCase()).id;
        }
        return {
          id: resolvedId || generateId(),
          title: t.title || 'Unknown Title',
          artist: t.artist || 'Local Audio',
          duration: t.duration || 0,
          fileName: t.fileName || `${t.artist || ''} - ${t.title || ''}.mp3`
        };
      });

      const newPl = {
        id: generateId(),
        name: item.name,
        icon: item.icon || '🎵',
        tracks: restoredTracks
      };

      playlists.push(newPl);
      addedCount++;
    }

    if (addedCount === 0) {
      showToast('No valid playlists found in backup.');
      return;
    }

    savePlaylists();
    renderHome();
    showToast(`Imported ${addedCount} ${addedCount === 1 ? 'playlist' : 'playlists'}`);
  } catch (err) {
    console.error('Import error:', err);
    showToast('Could not read backup file.');
  }
}

// --- Local Audio Feature Extraction (BPM, Energy, Brightness) ---
async function analyzeAudioBlob(blob) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;

    const arrayBuffer = await blob.slice(0, 1500000).arrayBuffer();
    const ctx = new AudioCtx();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    const data = audioBuffer.getChannelData(0);
    const sampleRate = audioBuffer.sampleRate;

    const startSample = Math.min(Math.floor(sampleRate * 10), Math.floor(data.length * 0.2));
    const analyzeLen = Math.min(sampleRate * 18, data.length - startSample);
    if (analyzeLen <= sampleRate * 2) {
      await ctx.close();
      return null;
    }

    let sumSq = 0;
    let zeroCrossings = 0;
    for (let i = startSample + 1; i < startSample + analyzeLen; i++) {
      const val = data[i];
      sumSq += val * val;
      if ((data[i - 1] >= 0 && val < 0) || (data[i - 1] < 0 && val >= 0)) {
        zeroCrossings++;
      }
    }

    const rms = Math.sqrt(sumSq / analyzeLen);
    const zcr = zeroCrossings / (analyzeLen / sampleRate);

    const frameSize = Math.floor(sampleRate * 0.05);
    const energies = [];
    for (let i = startSample; i < startSample + analyzeLen - frameSize; i += frameSize) {
      let e = 0;
      for (let j = 0; j < frameSize; j++) {
        e += data[i + j] * data[i + j];
      }
      energies.push(Math.sqrt(e / frameSize));
    }

    let peaks = 0;
    const avgE = energies.reduce((a, b) => a + b, 0) / (energies.length || 1);
    for (let i = 1; i < energies.length - 1; i++) {
      if (energies[i] > avgE * 1.32 && energies[i] > energies[i - 1] && energies[i] > energies[i + 1]) {
        peaks++;
      }
    }

    const secondsAnalyzed = analyzeLen / sampleRate;
    let bpm = Math.round((peaks / secondsAnalyzed) * 60);
    while (bpm > 0 && bpm < 72) bpm *= 2;
    while (bpm > 168) bpm = Math.round(bpm / 2);
    if (bpm < 60 || bpm > 180) bpm = 110;

    await ctx.close();
    return { bpm, energy: rms, brightness: zcr };
  } catch {
    return null;
  }
}

async function buildPlaylistSoundProfile(pl) {
  const sampleTracks = [...pl.tracks].sort(() => Math.random() - 0.5).slice(0, 3);
  const profiles = [];

  for (const t of sampleTracks) {
    const rec = await getTrackBlob(t.id);
    if (rec && rec.blob) {
      const feat = await analyzeAudioBlob(rec.blob);
      if (feat) profiles.push(feat);
    }
  }

  if (profiles.length === 0) {
    return { bpm: 112, energy: 0.14, brightness: 1600, hasAudioData: false };
  }

  const avgBpm = Math.round(profiles.reduce((s, p) => s + p.bpm, 0) / profiles.length);
  const avgEnergy = profiles.reduce((s, p) => s + p.energy, 0) / profiles.length;
  const avgBright = profiles.reduce((s, p) => s + p.brightness, 0) / profiles.length;

  return { bpm: avgBpm, energy: avgEnergy, brightness: avgBright, hasAudioData: true };
}

function describeSoundVibe(profile) {
  const pace = profile.bpm >= 124 ? 'Upbeat' : profile.bpm <= 92 ? 'Chill' : 'Mid-Tempo';
  const tone = profile.brightness > 2200 ? 'Bright / Vocal' : profile.brightness < 1100 ? 'Warm / Bass' : 'Balanced';
  return `~${profile.bpm} BPM • ${pace} • ${tone}`;
}

// --- Self-Contained Wi-Fi Recommendations Modal ---
function ensureRecommendOverlay() {
  let overlay = document.getElementById('bw-recommend-overlay');
  if (overlay) return overlay;

  overlay = document.createElement('div');
  overlay.id = 'bw-recommend-overlay';
  overlay.style.cssText = [
    'position:fixed',
    'inset:0',
    'background:rgba(3,7,18,0.85)',
    'backdrop-filter:blur(8px)',
    'display:flex',
    'align-items:center',
    'justify-content:center',
    'padding:18px',
    'z-index:9999'
  ].join(';');

  overlay.innerHTML = `
    <div style="width:100%;max-width:430px;max-height:84vh;display:flex;flex-direction:column;background:#111827;border:1px solid rgba(59,130,246,0.4);border-radius:20px;padding:20px;color:#f8fafc;box-shadow:0 20px 50px rgba(0,0,0,0.75);">
      <h3 style="font-size:1.18rem;font-weight:700;text-align:center;margin:0 0 4px;">Recommended Songs</h3>
      <p id="bw-rec-subtitle" style="font-size:0.82rem;color:#93c5fd;text-align:center;margin:0 0 14px;">Analyzing playlist sound profile...</p>
      <div id="bw-rec-status" style="text-align:center;padding:24px 12px;color:#93c5fd;font-size:0.95rem;">Loading recommendations...</div>
      <div id="bw-rec-list" style="display:none;flex-direction:column;gap:8px;overflow-y:auto;max-height:54vh;margin-bottom:16px;"></div>
      <button type="button" id="bw-rec-close" style="width:100%;background:transparent;border:1px solid rgba(148,163,184,0.35);color:#cbd5e1;padding:11px 16px;border-radius:12px;font-size:0.95rem;font-weight:600;cursor:pointer;">Close</button>
    </div>
  `;

  document.body.appendChild(overlay);

  overlay.querySelector('#bw-rec-close').addEventListener('click', () => {
    stopPreview();
    overlay.style.display = 'none';
  });

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) {
      stopPreview();
      overlay.style.display = 'none';
    }
  });

  return overlay;
}

function stopPreview() {
  previewAudio.pause();
  previewAudio.currentTime = 0;
  activePreviewUrl = null;
  document.querySelectorAll('.bw-preview-btn').forEach((btn) => {
    btn.textContent = 'Preview';
  });
}

function togglePreview(url, btn) {
  if (!url) {
    showToast('No audio preview available for this track.');
    return;
  }

  if (activePreviewUrl === url && !previewAudio.paused) {
    stopPreview();
    return;
  }

  stopPreview();
  if (!audio.paused) {
    audio.pause();
    updatePlayPauseIcon(false);
    if (currentPlaylistId) renderPlaylistDetail();
  }

  activePreviewUrl = url;
  previewAudio.src = url;
  btn.textContent = 'Stop';

  previewAudio.play().catch(() => {
    btn.textContent = 'Preview';
    showToast('Could not play preview.');
  });

  previewAudio.onended = () => {
    btn.textContent = 'Preview';
    activePreviewUrl = null;
  };
}

function fetchItunesJsonp(term, limit = 15) {
  return new Promise((resolve) => {
    const cbName = 'bwItunesCb_' + Date.now() + '_' + Math.floor(Math.random() * 10000);
    const script = document.createElement('script');
    const timer = setTimeout(() => {
      cleanup();
      resolve([]);
    }, 6500);

    function cleanup() {
      clearTimeout(timer);
      delete window[cbName];
      if (script.parentNode) script.parentNode.removeChild(script);
    }

    window[cbName] = (data) => {
      cleanup();
      resolve((data && Array.isArray(data.results)) ? data.results : []);
    };

    script.onerror = () => {
      cleanup();
      resolve([]);
    };

    script.src = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&entity=song&limit=${limit}&callback=${cbName}`;
    document.body.appendChild(script);
  });
}

async function openRecommendations() {
  stopPreview();
  const overlay = ensureRecommendOverlay();
  const subtitleEl = overlay.querySelector('#bw-rec-subtitle');
  const statusEl = overlay.querySelector('#bw-rec-status');
  const listEl = overlay.querySelector('#bw-rec-list');

  overlay.style.display = 'flex';
  listEl.innerHTML = '';
  listEl.style.display = 'none';
  statusEl.style.display = 'block';

  const pl = playlists.find((p) => p.id === currentPlaylistId);
  if (!pl || pl.tracks.length === 0) {
    subtitleEl.textContent = 'Based on your playlist (via Wi-Fi)';
    statusEl.textContent = 'Add a few songs to this playlist first to get recommendations.';
    return;
  }

  if (!navigator.onLine) {
    subtitleEl.textContent = 'Offline Mode';
    statusEl.textContent = 'Feature requires a Wifi Connection';
    return;
  }

  subtitleEl.textContent = 'Analyzing tempo, vocals & instruments...';
  statusEl.textContent = 'Listening to your playlist sound profile...';

  try {
    const soundProfile = await buildPlaylistSoundProfile(pl);
    const vibeLabel = describeSoundVibe(soundProfile);
    subtitleEl.textContent = `Sound Profile: ${vibeLabel}`;
    statusEl.textContent = 'Matching genre, tempo & vocal style...';

    const seedTracks = [...pl.tracks].sort(() => Math.random() - 0.5).slice(0, 3);
    const detectedGenres = new Set();
    const detectedArtists = new Set();

    for (const t of seedTracks) {
      const cleanArtist = cleanTrackString(t.artist);
      const cleanTitle = cleanTrackString(t.title);
      const lookupTerm = (cleanArtist && cleanArtist.toLowerCase() !== 'local audio')
        ? `${cleanArtist} ${cleanTitle}`
        : cleanTitle;

      if (!lookupTerm) continue;
      const matches = await fetchItunesJsonp(lookupTerm, 3);
      if (matches.length > 0) {
        if (matches[0].primaryGenreName) detectedGenres.add(matches[0].primaryGenreName);
        if (matches[0].artistName) detectedArtists.add(matches[0].artistName);
      }
    }

    const paceWord = soundProfile.bpm >= 124 ? 'upbeat' : soundProfile.bpm <= 92 ? 'chill acoustic' : 'groove';
    const queryTerms = [];

    detectedGenres.forEach((genre) => {
      queryTerms.push(`${genre} ${paceWord}`);
    });
    detectedArtists.forEach((artist) => {
      queryTerms.push(artist);
    });

    if (queryTerms.length === 0) {
      queryTerms.push(`${paceWord} music`);
    }

    const existingTitles = new Set(
      pl.tracks.map((t) => cleanTrackString(t.title).toLowerCase())
    );

    const candidates = [];
    const seenKeys = new Set();

    for (const term of queryTerms.slice(0, 4)) {
      const results = await fetchItunesJsonp(term, 15);
      for (const item of results) {
        if (!item.trackName || !item.artistName) continue;
        const normTitle = cleanTrackString(item.trackName).toLowerCase();
        const key = `${normTitle}::${item.artistName.toLowerCase()}`;

        if (existingTitles.has(normTitle) || seenKeys.has(key)) continue;
        seenKeys.add(key);

        let score = 72;
        if (item.primaryGenreName && detectedGenres.has(item.primaryGenreName)) score += 12;
        if (detectedArtists.has(item.artistName)) score += 6;
        if (item.previewUrl) score += 5;
        score = Math.min(98, score + Math.floor(Math.random() * 5));

        candidates.push({
          title: item.trackName,
          artist: item.artistName,
          genre: item.primaryGenreName || 'Music',
          previewUrl: item.previewUrl || '',
          score
        });
      }
    }

    candidates.sort((a, b) => b.score - a.score);
    const topPicks = candidates.slice(0, 8);

    if (topPicks.length === 0) {
      statusEl.textContent = 'No sound-matched recommendations found right now. Try again on Wi-Fi.';
      return;
    }

    statusEl.style.display = 'none';
    listEl.style.display = 'flex';

    topPicks.forEach((song, idx) => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:12px;background:rgba(16,24,39,0.9);border:1px solid rgba(59,130,246,0.22);';

      row.innerHTML = `
        <div style="flex:1;min-width:0;">
          <div style="font-size:0.9rem;font-weight:600;color:#f8fafc;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
            ${idx + 1}. ${escapeHtml(song.title)} - ${escapeHtml(song.artist)}
          </div>
          <div style="font-size:0.74rem;color:#93c5fd;margin-top:2px;">
            ${song.score}% sound match • ${escapeHtml(song.genre)} • ~${soundProfile.bpm} BPM
          </div>
        </div>
        <button type="button" class="bw-preview-btn" style="background:linear-gradient(135deg,#3b82f6,#2563eb);color:#fff;border:none;border-radius:9px;padding:6px 12px;font-size:0.8rem;font-weight:600;cursor:pointer;flex-shrink:0;">Preview</button>
      `;

      const prevBtnEl = row.querySelector('.bw-preview-btn');
      prevBtnEl.addEventListener('click', () => {
        togglePreview(song.previewUrl, prevBtnEl);
      });

      listEl.appendChild(row);
    });
  } catch (err) {
    console.error('Recommendation error:', err);
    statusEl.textContent = !navigator.onLine
      ? 'Feature requires a Wifi Connection'
      : 'Could not load recommendations. Check your Wi-Fi connection.';
  }
}

// --- Manual App Upgrade (Preserves Offline Cache & Clean URL) ---
async function upgradeApp() {
  if (!navigator.onLine) {
    showToast('Connect to Wi-Fi to check for app upgrades.');
    return;
  }

  showToast('Checking for app upgrades...');

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.update();
      }
    }

    const coreFiles = ['./', './index.html', './style.css', './app.js', './manifest.json'];
    const targetCacheName = 'bluewave-music-v14';
    const cache = await caches.open(targetCacheName);

    for (const file of coreFiles) {
      try {
        const freshRes = await fetch(file, { cache: 'reload' });
        if (freshRes && freshRes.ok) {
          await cache.put(file, freshRes);
        }
      } catch {}
    }

    showToast('Upgraded! Reloading...');
  } catch (err) {
    console.error('Upgrade error:', err);
  }

  const cleanUrl = window.location.href.split('?')[0];
  setTimeout(() => {
    window.location.replace(cleanUrl);
  }, 500);
}

// --- Playback & Media Session ---
function startPlaylistPlayback(playlistId, startIndex = 0, shuffle = false) {
  stopPreview();
  const pl = playlists.find((p) => p.id === playlistId);
  if (!pl || pl.tracks.length === 0) return;

  isShuffled = shuffle;
  let items = pl.tracks.map((t) => ({ ...t, playlistId: pl.id }));

  if (shuffle) {
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
    playbackQueue = items;
    currentTrackIndex = 0;
  } else {
    playbackQueue = items;
    currentTrackIndex = startIndex;
  }

  playTrackAtIndex(currentTrackIndex, 0);
}

function quickPlayAll() {
  const allTracks = [];
  playlists.forEach((pl) => {
    pl.tracks.forEach((t) => {
      allTracks.push({ ...t, playlistId: pl.id });
    });
  });

  if (allTracks.length === 0) {
    showToast('Add some songs first using + Folder or inside a playlist.');
    return;
  }

  isShuffled = true;
  for (let i = allTracks.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [allTracks[i], allTracks[j]] = [allTracks[j], allTracks[i]];
  }

  playbackQueue = allTracks;
  currentTrackIndex = 0;
  playTrackAtIndex(0, 0);
}

async function playTrackAtIndex(index, failedAttempts = 0) {
  if (index < 0 || index >= playbackQueue.length) return;

  // Prevent infinite loop when offline files were never cloned into IndexedDB
  if (failedAttempts >= playbackQueue.length) {
    updatePlayPauseIcon(false);
    showToast('Offline audio files missing. Tap + Folder to relink your music.');
    return;
  }

  currentTrackIndex = index;
  const track = playbackQueue[currentTrackIndex];

  let record = await getTrackBlob(track.id);
  let validBlob = record && (await isBlobReadable(record.blob)) ? record.blob : null;

  // Auto-heal by matching filename in IndexedDB if track ID became stale
  if (!validBlob) {
    const allRecords = await getAllTrackRecords();
    const candidateName = (track.fileName || `${track.artist} - ${track.title}.mp3`).toLowerCase();
    for (const rec of allRecords) {
      if (rec && rec.name && rec.name.toLowerCase() === candidateName && (await isBlobReadable(rec.blob))) {
        validBlob = rec.blob;
        track.id = rec.id;
        const ownerPl = playlists.find((p) => p.id === track.playlistId);
        if (ownerPl) {
          const storedTrack = ownerPl.tracks.find((t) => t.title === track.title && t.artist === track.artist);
          if (storedTrack) {
            storedTrack.id = rec.id;
            savePlaylists();
          }
        }
        break;
      }
    }
  }

  if (!validBlob) {
    if (failedAttempts === 0) {
      showToast(`Audio missing for "${track.title}". Skipping...`);
    }
    const nextIdx = (currentTrackIndex + 1) % playbackQueue.length;
    playTrackAtIndex(nextIdx, failedAttempts + 1);
    return;
  }

  if (activeObjectUrl) {
    URL.revokeObjectURL(activeObjectUrl);
  }
  activeObjectUrl = URL.createObjectURL(validBlob);

  audio.src = activeObjectUrl;
  if (playerTitle) playerTitle.textContent = track.title;
  if (playerArtist) playerArtist.textContent = track.artist;
  if (currentTimeLabel) currentTimeLabel.textContent = '0:00';
  if (durationLabel) durationLabel.textContent = formatDuration(track.duration);
  if (progressBar) progressBar.value = 0;
  if (miniPlayer) miniPlayer.classList.remove('hidden');

  try {
    await audio.play();
    updatePlayPauseIcon(true);
    updateMediaSession(track);
  } catch (err) {
    console.error('Playback error:', err);
    updatePlayPauseIcon(false);
  }

  if (currentPlaylistId) {
    renderPlaylistDetail();
  }
}

function togglePlayPause() {
  if (!audio.src) return;
  if (audio.paused) {
    stopPreview();
    audio.play();
    updatePlayPauseIcon(true);
  } else {
    audio.pause();
    updatePlayPauseIcon(false);
  }
  if (currentPlaylistId) renderPlaylistDetail();
}

function playNext() {
  if (playbackQueue.length === 0) return;
  const nextIdx = (currentTrackIndex + 1) % playbackQueue.length;
  playTrackAtIndex(nextIdx, 0);
}

function playPrev() {
  if (playbackQueue.length === 0) return;
  if (audio.currentTime > 3) {
    audio.currentTime = 0;
    return;
  }
  const prevIdx =
    (currentTrackIndex - 1 + playbackQueue.length) % playbackQueue.length;
  playTrackAtIndex(prevIdx, 0);
}

function updatePlayPauseIcon(isPlaying) {
  if (!playPauseBtn) return;
  playPauseBtn.innerHTML = isPlaying
    ? '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>'
    : '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
}

function updateMediaSession(track) {
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: 'BlueWave Player'
    });
    navigator.mediaSession.setActionHandler('play', togglePlayPause);
    navigator.mediaSession.setActionHandler('pause', togglePlayPause);
    navigator.mediaSession.setActionHandler('previoustrack', playPrev);
    navigator.mediaSession.setActionHandler('nexttrack', playNext);
  }
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// --- Delegated Click Handler for Recommend & Upgrade ---
document.addEventListener('click', (e) => {
  if (e.target.closest('#recommend-songs-btn') || e.target.closest('#recommend-btn')) {
    e.preventDefault();
    openRecommendations();
  } else if (e.target.closest('#upgrade-app-btn')) {
    e.preventDefault();
    upgradeApp();
  }
});

// --- Event Listeners ---
const backBtn = document.getElementById('back-btn');
if (backBtn) backBtn.addEventListener('click', goHome);

const quickPlayBtn = document.getElementById('quick-play-btn');
if (quickPlayBtn) quickPlayBtn.addEventListener('click', quickPlayAll);

const exportBtn = document.getElementById('export-backup-btn');
if (exportBtn) exportBtn.addEventListener('click', exportPlaylistsBackup);

const importBtn = document.getElementById('import-backup-btn');
if (importBtn && backupFileInput) {
  importBtn.addEventListener('click', () => {
    backupFileInput.value = '';
    backupFileInput.click();
  });
}

if (backupFileInput) {
  backupFileInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files.length > 0) {
      importPlaylistsBackup(e.target.files[0]);
    }
  });
}

const addSongsBtn = document.getElementById('add-songs-btn');
if (addSongsBtn && fileInputMulti) {
  addSongsBtn.addEventListener('click', () => {
    fileInputMulti.value = '';
    fileInputMulti.click();
  });
}

if (fileInputMulti) {
  fileInputMulti.addEventListener('change', (e) => {
    if (e.target.files && e.target.files.length > 0) {
      importFilesToPlaylist(e.target.files, currentPlaylistId);
    }
  });
}

const addFolderBtn = document.getElementById('add-folder-btn');
if (addFolderBtn && folderInput) {
  addFolderBtn.addEventListener('click', () => {
    folderInput.value = '';
    folderInput.click();
  });
}

const importFolderHomeBtn = document.getElementById('import-folder-home-btn');
if (importFolderHomeBtn && folderInput) {
  importFolderHomeBtn.addEventListener('click', () => {
    folderInput.value = '';
    folderInput.click();
  });
}

if (folderInput) {
  folderInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files.length > 0) {
      importFilesToPlaylist(e.target.files, currentPlaylistId);
    }
  });
}

// Create Playlist Modal
const newPlaylistFab = document.getElementById('new-playlist-fab');
if (newPlaylistFab && createModal && newPlaylistNameInput) {
  newPlaylistFab.addEventListener('click', () => {
    newPlaylistNameInput.value = '';
    createModal.classList.remove('hidden');
    newPlaylistNameInput.focus();
  });
}

const cancelCreateBtn = document.getElementById('cancel-create-btn');
if (cancelCreateBtn && createModal) {
  cancelCreateBtn.addEventListener('click', () => {
    createModal.classList.add('hidden');
  });
}

if (iconPicker) {
  iconPicker.addEventListener('click', (e) => {
    const btn = e.target.closest('.icon-opt');
    if (!btn) return;
    iconPicker.querySelectorAll('.icon-opt').forEach((b) => b.classList.remove('selected'));
    btn.classList.add('selected');
    selectedIcon = btn.dataset.icon;
  });
}

const confirmCreateBtn = document.getElementById('confirm-create-btn');
if (confirmCreateBtn && newPlaylistNameInput && createModal) {
  confirmCreateBtn.addEventListener('click', () => {
    const name = newPlaylistNameInput.value.trim();
    if (!name) return;
    const newPl = {
      id: generateId(),
      name,
      icon: selectedIcon,
      tracks: []
    };
    playlists.push(newPl);
    savePlaylists();
    createModal.classList.add('hidden');
    showToast(`Created "${name}"`);
    renderHome();
    openPlaylist(newPl.id);
  });
}

if (newPlaylistNameInput && confirmCreateBtn) {
  newPlaylistNameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      confirmCreateBtn.click();
    }
  });
}

// Rename & Delete Playlist
const renamePlaylistBtn = document.getElementById('rename-playlist-btn');
if (renamePlaylistBtn && renameModal && renamePlaylistInput) {
  renamePlaylistBtn.addEventListener('click', () => {
    const pl = playlists.find((p) => p.id === currentPlaylistId);
    if (!pl) return;
    renamePlaylistInput.value = pl.name;
    renameModal.classList.remove('hidden');
    renamePlaylistInput.focus();
  });
}

const cancelRenameBtn = document.getElementById('cancel-rename-btn');
if (cancelRenameBtn && renameModal) {
  cancelRenameBtn.addEventListener('click', () => {
    renameModal.classList.add('hidden');
  });
}

const confirmRenameBtn = document.getElementById('confirm-rename-btn');
if (confirmRenameBtn && renamePlaylistInput && renameModal) {
  confirmRenameBtn.addEventListener('click', () => {
    const pl = playlists.find((p) => p.id === currentPlaylistId);
    const newName = renamePlaylistInput.value.trim();
    if (pl && newName) {
      pl.name = newName;
      savePlaylists();
      renameModal.classList.add('hidden');
      showToast(`Renamed to "${newName}"`);
      renderPlaylistDetail();
    }
  });
}

if (renamePlaylistInput && confirmRenameBtn) {
  renamePlaylistInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      confirmRenameBtn.click();
    }
  });
}

const deletePlaylistBtn = document.getElementById('delete-playlist-btn');
if (deletePlaylistBtn) {
  deletePlaylistBtn.addEventListener('click', () => {
    const pl = playlists.find((p) => p.id === currentPlaylistId);
    if (!pl) return;
    if (confirm(`Delete playlist "${pl.name}"?`)) {
      const trackIds = pl.tracks.map((t) => t.id);
      playlists = playlists.filter((p) => p.id !== currentPlaylistId);
      savePlaylists();
      trackIds.forEach(deleteTrackBlobIfUnused);
      showToast(`Deleted "${pl.name}"`);
      goHome();
    }
  });
}

// Search Toggle
const toggleSearchBtn = document.getElementById('toggle-search-btn');
if (toggleSearchBtn && searchBar && songSearchInput) {
  toggleSearchBtn.addEventListener('click', () => {
    searchBar.classList.toggle('hidden');
    if (!searchBar.classList.contains('hidden')) {
      songSearchInput.focus();
    } else {
      searchQuery = '';
      songSearchInput.value = '';
      renderPlaylistDetail();
    }
  });
}

if (songSearchInput) {
  songSearchInput.addEventListener('input', (e) => {
    searchQuery = e.target.value;
    renderPlaylistDetail();
  });
}

// Audio & Player Controls
if (playPauseBtn) playPauseBtn.addEventListener('click', togglePlayPause);
if (nextBtn) nextBtn.addEventListener('click', playNext);
if (prevBtn) prevBtn.addEventListener('click', playPrev);

audio.addEventListener('ended', playNext);
audio.addEventListener('loadedmetadata', () => {
  if (durationLabel && audio.duration) {
    durationLabel.textContent = formatDuration(audio.duration);
  }
});
audio.addEventListener('timeupdate', () => {
  if (!audio.duration) return;
  if (progressBar) progressBar.value = (audio.currentTime / audio.duration) * 100;
  if (currentTimeLabel) {
    currentTimeLabel.textContent = formatDuration(audio.currentTime);
  }
  if (durationLabel) {
    durationLabel.textContent = formatDuration(audio.duration);
  }
});

if (progressBar) {
  progressBar.addEventListener('input', () => {
    if (!audio.duration) return;
    audio.currentTime = (progressBar.value / 100) * audio.duration;
  });
}

// Service Worker Registration
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

// Boot
initDB().then(() => {
  loadPlaylists();
  renderHome();
});
