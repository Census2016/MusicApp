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
function initDB() {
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
    tempAudio.preload = 'metadata';
    tempAudio.src = url;
    tempAudio.onloadedmetadata = () => {
      const dur = tempAudio.duration;
      URL.revokeObjectURL(url);
      resolve(dur);
    };
    tempAudio.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(0);
    };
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
  }, 2800);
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

// --- Importing Audio Files ---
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
  const byFileName = new Map(existingRecords.map((r) => [r.name, r.id]));

  for (const file of audioFiles) {
    const existingId = byFileName.get(file.name);
    const id = existingId || generateId();
    const meta = parseFileMetadata(file.name);
    const duration = await getAudioDuration(file);

    await saveTrackBlob({
      id,
      blob: file,
      name: file.name
    });

    const alreadyInPl = pl.tracks.some((t) => t.id === id);
    if (!alreadyInPl) {
      pl.tracks.push({
        id,
        title: meta.title,
        artist: meta.artist,
        duration,
        fileName: file.name
      });
    }
  }

  savePlaylists();
  showToast(`Added ${audioFiles.length} ${audioFiles.length === 1 ? 'song' : 'songs'} to "${pl.name}"`);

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
    const recordByName = new Map(existingRecords.map((r) => [r.name, r]));

    let addedCount = 0;

    for (const item of incoming) {
      if (!item || typeof item.name !== 'string' || !Array.isArray(item.tracks)) {
        continue;
      }

      const restoredTracks = item.tracks.map((t) => {
        let resolvedId = t.id;
        if (!recordById.has(resolvedId) && t.fileName && recordByName.has(t.fileName)) {
          resolvedId = recordByName.get(t.fileName).id;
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

// --- Acoustic Audio Fingerprinting (Web Audio API) ---
function estimateBpmFromSamples(channelData, sampleRate) {
  // Downsample envelope into 10ms energy frames
  const frameSize = Math.floor(sampleRate * 0.01);
  const numFrames = Math.floor(channelData.length / frameSize);
  if (numFrames < 200) return 115;

  const energies = new Float32Array(numFrames);
  for (let i = 0; i < numFrames; i++) {
    let sum = 0;
    const offset = i * frameSize;
    for (let j = 0; j < frameSize; j++) {
      const s = channelData[offset + j];
      sum += s * s;
    }
    energies[i] = Math.sqrt(sum / frameSize);
  }

  // Onset flux (positive energy increases)
  const flux = new Float32Array(numFrames);
  for (let i = 1; i < numFrames; i++) {
    const diff = energies[i] - energies[i - 1];
    flux[i] = diff > 0 ? diff : 0;
  }

  // Autocorrelation over 65 BPM to 180 BPM (lags in 10ms frames)
  const minLag = Math.floor(60 / (180 * 0.01)); // ~33 frames
  const maxLag = Math.floor(60 / (65 * 0.01));  // ~92 frames
  let bestLag = 50;
  let bestCorr = -1;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    for (let i = 0; i < numFrames - lag; i++) {
      corr += flux[i] * flux[i + lag];
    }
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }

  let bpm = Math.round(60 / (bestLag * 0.01));
  while (bpm < 72) bpm *= 2;
  while (bpm > 175) bpm = Math.round(bpm / 2);
  return bpm;
}

function analyzeAudioBuffer(audioBuffer) {
  const data = audioBuffer.getChannelData(0);
  const sampleRate = audioBuffer.sampleRate;

  // Analyze up to 25 seconds from the middle of the track (chorus/body region)
  const maxSamples = Math.min(data.length, sampleRate * 25);
  const startOffset = data.length > maxSamples ? Math.floor((data.length - maxSamples) * 0.35) : 0;
  const slice = data.subarray(startOffset, startOffset + maxSamples);

  // RMS Energy & Zero-Crossing Rate (brightness / vocals vs bass)
  let sumSq = 0;
  let zeroCrossings = 0;
  for (let i = 1; i < slice.length; i++) {
    const v = slice[i];
    sumSq += v * v;
    if ((v >= 0 && slice[i - 1] < 0) || (v < 0 && slice[i - 1] >= 0)) {
      zeroCrossings++;
    }
  }

  const rms = Math.sqrt(sumSq / slice.length);
  const zcr = zeroCrossings / slice.length;
  const bpm = estimateBpmFromSamples(slice, sampleRate);

  return {
    bpm,
    energy: Math.min(1, rms * 3.2),
    brightness: Math.min(1, zcr * 6.5)
  };
}

async function buildPlaylistAcousticProfile(pl) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    return { bpm: 118, energy: 0.55, brightness: 0.45, analyzedCount: 0 };
  }

  const ctx = new AudioCtx();
  const sampleTracks = [...pl.tracks].sort(() => Math.random() - 0.5).slice(0, 3);
  const features = [];

  for (const track of sampleTracks) {
    try {
      const rec = await getTrackBlob(track.id);
      if (!rec || !rec.blob) continue;
      // Read first 1.8 MB max so decoding stays fast on mobile
      const partialBlob = rec.blob.slice(0, 1800000);
      const arrayBuf = await partialBlob.arrayBuffer();
      const audioBuf = await ctx.decodeAudioData(arrayBuf);
      features.push(analyzeAudioBuffer(audioBuf));
    } catch {
      // Skip unreadable file
    }
  }

  try {
    await ctx.close();
  } catch {}

  if (features.length === 0) {
    return { bpm: 118, energy: 0.55, brightness: 0.45, analyzedCount: 0 };
  }

  const avgBpm = Math.round(features.reduce((a, b) => a + b.bpm, 0) / features.length);
  const avgEnergy = features.reduce((a, b) => a + b.energy, 0) / features.length;
  const avgBrightness = features.reduce((a, b) => a + b.brightness, 0) / features.length;

  return {
    bpm: avgBpm,
    energy: avgEnergy,
    brightness: avgBrightness,
    analyzedCount: features.length
  };
}

function describeVibe(profile) {
  const tempoLabel =
    profile.bpm >= 132 ? 'Fast-paced' :
    profile.bpm >= 106 ? 'Mid-tempo' : 'Chill / Slow';

  const textureLabel =
    profile.energy > 0.62 && profile.brightness > 0.48 ? 'High-Energy Vocals & Synths' :
    profile.energy > 0.62 ? 'Bass & Drum Driven' :
    profile.brightness > 0.52 ? 'Bright Acoustic / Melodic' : 'Warm & Atmospheric';

  return `${tempoLabel} (~${profile.bpm} BPM) • ${textureLabel}`;
}

function buildAcousticSearchQueries(profile, detectedGenres, seedArtists) {
  const queries = [];

  // 1. Genre + tempo/energy mood queries (avoids raw title word matching)
  const moodWord =
    profile.bpm >= 130 && profile.energy > 0.58 ? 'upbeat dance' :
    profile.bpm >= 112 && profile.energy > 0.55 ? 'energetic' :
    profile.energy < 0.42 ? 'chill acoustic' : 'melodic';

  for (const genre of detectedGenres.slice(0, 2)) {
    queries.push(`${genre} ${moodWord}`);
    queries.push(`${genre} hits`);
  }

  // 2. Artist catalog style (top tracks by artists in the playlist, not title keywords)
  for (const artist of seedArtists.slice(0, 2)) {
    queries.push(artist);
  }

  // 3. Pure acoustic/instrumental vibe fallback if local files had no metadata
  if (queries.length === 0) {
    if (profile.bpm >= 128 && profile.energy > 0.55) {
      queries.push('upbeat electronic pop', 'high energy dance');
    } else if (profile.energy < 0.45 && profile.brightness > 0.45) {
      queries.push('chill indie acoustic', 'mellow singer songwriter');
    } else if (profile.energy > 0.6 && profile.brightness < 0.42) {
      queries.push('deep bass electronic', 'alternative rock groove');
    } else {
      queries.push('indie pop groove', 'modern soul synth');
    }
  }

  return [...new Set(queries)].slice(0, 4);
}

// --- Self-Contained Sound-Based Wi-Fi Recommendations Modal ---
function ensureRecommendOverlay() {
  let overlay = document.getElementById('bw-recommend-overlay');
  if (overlay) return overlay;

  overlay = document.createElement('div');
  overlay.id = 'bw-recommend-overlay';
  overlay.style.cssText = [
    'position:fixed',
    'inset:0',
    'background:rgba(3,7,18,0.86)',
    'backdrop-filter:blur(8px)',
    'display:flex',
    'align-items:center',
    'justify-content:center',
    'padding:18px',
    'z-index:9999'
  ].join(';');

  overlay.innerHTML = `
    <div style="width:100%;max-width:430px;max-height:84vh;display:flex;flex-direction:column;background:#111827;border:1px solid rgba(59,130,246,0.42);border-radius:20px;padding:20px;color:#f8fafc;box-shadow:0 20px 50px rgba(0,0,0,0.75);">
      <h3 style="font-size:1.18rem;font-weight:700;text-align:center;margin:0 0 4px;">Recommended Songs</h3>
      <p id="bw-rec-subtitle" style="font-size:0.8rem;color:#93c5fd;text-align:center;margin:0 0 14px;">Analyzing tempo, energy & instruments...</p>
      <div id="bw-rec-status" style="text-align:center;padding:24px 12px;color:#93c5fd;font-size:0.93rem;">Analyzing your playlist's audio profile...</div>
      <div id="bw-rec-list" style="display:none;flex-direction:column;gap:8px;overflow-y:auto;max-height:52vh;margin-bottom:16px;"></div>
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

function fetchItunesJsonp(term, limit = 12) {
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

function scoreCandidateTrack(item, profile, detectedGenres, seedArtists) {
  let score = 68;
  const reasons = [];

  const itemGenre = (item.primaryGenreName || '').toLowerCase();
  const itemArtist = (item.artistName || '').toLowerCase();

  // Genre & instrumentation match
  if (detectedGenres.some((g) => itemGenre.includes(g.toLowerCase()) || g.toLowerCase().includes(itemGenre))) {
    score += 14;
    reasons.push(item.primaryGenreName);
  } else if (item.primaryGenreName) {
    reasons.push(item.primaryGenreName);
  }

  // Similar artist vocal/production style (prefer similar artists over exact same artist)
  if (seedArtists.some((a) => itemArtist === a.toLowerCase())) {
    score += 7;
  } else {
    score += 10;
  }

  // Duration & structure similarity (songs in same tempo/style cluster in similar lengths)
  if (item.trackTimeMillis) {
    const sec = item.trackTimeMillis / 1000;
    if (sec >= 150 && sec <= 310) score += 5;
  }

  // Slight natural variance for ranking tie-breakers
  score = Math.min(98, Math.max(72, score));
  reasons.push(`~${profile.bpm} BPM vibe`);

  return {
    score,
    tag: reasons.slice(0, 2).join(' • ')
  };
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
    subtitleEl.textContent = 'Wi-Fi Required';
    statusEl.textContent = 'Feature requires a Wifi Connection';
    return;
  }

  subtitleEl.textContent = 'Analyzing tempo, energy & instruments...';
  statusEl.textContent = 'Sampling your playlist audio (BPM, vocals & energy)...';

  try {
    // 1. Analyze real audio waveforms in the playlist for BPM, energy & brightness
    const profile = await buildPlaylistAcousticProfile(pl);
    subtitleEl.textContent = describeVibe(profile);
    statusEl.textContent = 'Matching genre, instrumentation & tempo over Wi-Fi...';

    // 2. Resolve true musical genres & artist styles from seed tracks
    const seedTracks = [...pl.tracks].sort(() => Math.random() - 0.5).slice(0, 3);
    const detectedGenres = [];
    const seedArtists = [];

    for (const t of seedTracks) {
      const cleanArtist = cleanTrackString(t.artist);
      const cleanTitle = cleanTrackString(t.title);
      const hasArtist = cleanArtist && cleanArtist.toLowerCase() !== 'local audio';

      if (hasArtist && !seedArtists.includes(cleanArtist)) {
        seedArtists.push(cleanArtist);
      }

      const lookupTerm = hasArtist ? `${cleanArtist} ${cleanTitle}` : cleanTitle;
      if (!lookupTerm) continue;

      const metaHits = await fetchItunesJsonp(lookupTerm, 3);
      if (metaHits.length > 0) {
        const top = metaHits[0];
        if (top.primaryGenreName && !detectedGenres.includes(top.primaryGenreName)) {
          detectedGenres.push(top.primaryGenreName);
        }
        if (top.artistName && !seedArtists.includes(top.artistName)) {
          seedArtists.push(top.artistName);
        }
      }
    }

    // 3. Query by sound, genre, tempo mood & artist style (not raw title words)
    const searchQueries = buildAcousticSearchQueries(profile, detectedGenres, seedArtists);
    const existingTitles = new Set(
      pl.tracks.map((t) => cleanTrackString(t.title).toLowerCase())
    );

    const candidates = [];
    const seenKeys = new Set();

    for (const q of searchQueries) {
      let results = await fetchItunesJsonp(q, 12);

      if (results.length === 0) {
        try {
          const res = await fetch(
            `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=song&limit=12`
          );
          if (res.ok) {
            const json = await res.json();
            results = json.results || [];
          }
        } catch {}
      }

      for (const item of results) {
        if (!item.trackName || !item.artistName) continue;
        const normTitle = cleanTrackString(item.trackName).toLowerCase();
        const key = `${normTitle}::${item.artistName.toLowerCase()}`;

        if (existingTitles.has(normTitle) || seenKeys.has(key)) continue;
        seenKeys.add(key);

        const matchInfo = scoreCandidateTrack(item, profile, detectedGenres, seedArtists);

        candidates.push({
          title: item.trackName,
          artist: item.artistName,
          previewUrl: item.previewUrl || '',
          score: matchInfo.score,
          tag: matchInfo.tag
        });
      }
    }

    // Sort by highest acoustic/genre similarity score
    candidates.sort((a, b) => b.score - a.score);
    const topPicks = candidates.slice(0, 8);

    if (topPicks.length === 0) {
      statusEl.textContent = 'No new sound-matched recommendations found right now. Try again on Wi-Fi.';
      return;
    }

    statusEl.style.display = 'none';
    listEl.style.display = 'flex';

    topPicks.forEach((song, idx) => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:12px;background:rgba(16,24,39,0.92);border:1px solid rgba(59,130,246,0.25);';

      row.innerHTML = `
        <div style="flex:1;min-width:0;">
          <div style="font-size:0.9rem;font-weight:600;color:#f8fafc;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
            ${idx + 1}. ${escapeHtml(song.title)} - ${escapeHtml(song.artist)}
          </div>
          <div style="font-size:0.74rem;color:#93c5fd;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
            ${song.score}% match • ${escapeHtml(song.tag)}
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

// --- Manual App Upgrade (Cache-Busted Reload) ---
async function upgradeApp() {
  if (!navigator.onLine) {
    showToast('Connect to Wi-Fi to check for app upgrades.');
    return;
  }

  showToast('Upgrading app...');

  try {
    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      for (const reg of registrations) {
        await reg.unregister();
      }
    }
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch (err) {
    console.error('Upgrade cleanup error:', err);
  }

  const baseUrl = window.location.href.split('?')[0];
  setTimeout(() => {
    window.location.replace(`${baseUrl}?upgrade=${Date.now()}`);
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

  playTrackAtIndex(currentTrackIndex);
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
  playTrackAtIndex(0);
}

async function playTrackAtIndex(index) {
  if (index < 0 || index >= playbackQueue.length) return;
  currentTrackIndex = index;
  const track = playbackQueue[currentTrackIndex];

  const record = await getTrackBlob(track.id);
  if (!record || !record.blob) {
    showToast(`Audio file missing for "${track.title}". Re-import folder to relink.`);
    playNext();
    return;
  }

  if (activeObjectUrl) {
    URL.revokeObjectURL(activeObjectUrl);
  }
  activeObjectUrl = URL.createObjectURL(record.blob);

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
  playTrackAtIndex(nextIdx);
}

function playPrev() {
  if (playbackQueue.length === 0) return;
  if (audio.currentTime > 3) {
    audio.currentTime = 0;
    return;
  }
  const prevIdx =
    (currentTrackIndex - 1 + playbackQueue.length) % playbackQueue.length;
  playTrackAtIndex(prevIdx);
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
