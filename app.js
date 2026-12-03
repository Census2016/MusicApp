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
previewAudio.preload = 'none';
let activePreviewBtn = null;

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

function getAllTrackBlobs() {
  return new Promise((resolve, reject) => {
    if (!db) return resolve([]);
    const tx = db.transaction(STORE_TRACKS, 'readonly');
    const req = tx.objectStore(STORE_TRACKS).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = (e) => reject(e.target.error);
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

const recommendModal = document.getElementById('recommend-modal');
const recommendList = document.getElementById('recommend-list');
const recommendStatus = document.getElementById('recommend-status');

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
  playlistsContainer.innerHTML = '';
  if (playlists.length === 0) {
    emptyHome.classList.remove('hidden');
    return;
  }
  emptyHome.classList.add('hidden');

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

  homeView.classList.remove('active');
  homeView.classList.add('hidden');
  playlistView.classList.remove('hidden');
  playlistView.classList.add('active');

  renderPlaylistDetail();
}

function goHome() {
  currentPlaylistId = null;
  playlistView.classList.remove('active');
  playlistView.classList.add('hidden');
  homeView.classList.remove('hidden');
  homeView.classList.add('active');
  renderHome();
}

function renderPlaylistDetail() {
  const pl = playlists.find((p) => p.id === currentPlaylistId);
  if (!pl) return goHome();

  currentPlaylistTitle.textContent = pl.name;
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
    emptyPlaylist.classList.remove('hidden');
    return;
  }
  emptyPlaylist.classList.add('hidden');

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

  const existingBlobs = await getAllTrackBlobs();
  const blobByName = new Map(existingBlobs.map((b) => [b.name, b.id]));

  for (const file of audioFiles) {
    let trackId = blobByName.get(file.name);
    const meta = parseFileMetadata(file.name);
    const duration = await getAudioDuration(file);

    if (!trackId) {
      trackId = generateId();
      await saveTrackBlob({
        id: trackId,
        blob: file,
        name: file.name
      });
      blobByName.set(file.name, trackId);
    }

    pl.tracks.push({
      id: trackId,
      fileName: file.name,
      title: meta.title,
      artist: meta.artist,
      duration
    });

    playlists.forEach((otherPl) => {
      otherPl.tracks.forEach((t) => {
        if (t.fileName === file.name) {
          t.id = trackId;
        }
      });
    });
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

  const payload = {
    app: 'BlueWave Music Player',
    version: 1,
    exportedAt: new Date().toISOString(),
    playlists: playlists
  };

  const jsonStr = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json' });
  const url = URL.createObjectURL(blob);

  const dateTag = new Date().toISOString().slice(0, 10);
  const a = document.createElement('a');
  a.href = url;
  a.download = `bluewave-playlists-backup-${dateTag}.json`;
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
    const importedList = Array.isArray(parsed) ? parsed : parsed.playlists;

    if (!Array.isArray(importedList) || importedList.length === 0) {
      showToast('Invalid or empty backup file.');
      return;
    }

    const existingBlobs = await getAllTrackBlobs();
    const blobByName = new Map(existingBlobs.map((b) => [b.name, b.id]));
    const blobById = new Set(existingBlobs.map((b) => b.id));

    let addedCount = 0;
    for (const item of importedList) {
      if (!item || typeof item.name !== 'string' || !Array.isArray(item.tracks)) {
        continue;
      }

      const restoredTracks = item.tracks.map((t) => {
        let resolvedId = t.id;
        if (!blobById.has(resolvedId) && t.fileName && blobByName.has(t.fileName)) {
          resolvedId = blobByName.get(t.fileName);
        }
        return {
          id: resolvedId || generateId(),
          fileName: t.fileName || '',
          title: t.title || 'Unknown Title',
          artist: t.artist || 'Local Audio',
          duration: t.duration || 0
        };
      });

      playlists.push({
        id: generateId(),
        name: item.name,
        icon: item.icon || '🎵',
        tracks: restoredTracks
      });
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
    console.error('Backup import error:', err);
    showToast('Could not read backup file.');
  }
}

// --- Wi-Fi Song Recommendations (JSONP + Fetch fallback) ---
function stopPreviewAudio() {
  previewAudio.pause();
  previewAudio.src = '';
  if (activePreviewBtn) {
    activePreviewBtn.textContent = 'Preview';
    activePreviewBtn.classList.remove('playing');
    activePreviewBtn = null;
  }
}

function queryItunesJsonp(term, limit = 8) {
  return new Promise((resolve, reject) => {
    const callbackName = 'itunesCb_' + Date.now() + '_' + Math.floor(Math.random() * 10000);
    const script = document.createElement('script');
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Request timed out'));
    }, 8000);

    function cleanup() {
      clearTimeout(timer);
      delete window[callbackName];
      if (script.parentNode) script.parentNode.removeChild(script);
    }

    window[callbackName] = (data) => {
      cleanup();
      resolve((data && data.results) || []);
    };

    script.onerror = () => {
      cleanup();
      reject(new Error('Network error'));
    };

    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&entity=song&limit=${limit}&callback=${callbackName}`;
    script.src = url;
    document.body.appendChild(script);
  });
}

async function openRecommendationsModal() {
  stopPreviewAudio();

  if (!navigator.onLine) {
    showToast('Feature requires a Wifi Connection');
    return;
  }

  const pl = playlists.find((p) => p.id === currentPlaylistId);
  if (!pl || pl.tracks.length === 0) {
    showToast('Add at least one song to this playlist first.');
    return;
  }

  const modal = document.getElementById('recommend-modal');
  const listEl = document.getElementById('recommend-list');
  const statusEl = document.getElementById('recommend-status');

  if (!modal || !listEl || !statusEl) {
    showToast('Please tap the Upgrade icon next to My Playlists first.');
    return;
  }

  listEl.innerHTML = '';
  statusEl.textContent = 'Searching for recommendations via Wi-Fi...';
  statusEl.classList.remove('hidden');
  modal.classList.remove('hidden');

  const existingTitles = new Set(
    pl.tracks.map((t) => `${t.title.toLowerCase()}|${t.artist.toLowerCase()}`)
  );

  // Build search terms from artists first, falling back to cleaned song titles
  const searchTerms = [];
  const seenTerms = new Set();

  for (const t of pl.tracks) {
    const artistClean = (t.artist || '').trim();
    if (artistClean && artistClean.toLowerCase() !== 'local audio' && !seenTerms.has(artistClean.toLowerCase())) {
      seenTerms.add(artistClean.toLowerCase());
      searchTerms.push(artistClean);
    }
    if (searchTerms.length >= 3) break;
  }

  if (searchTerms.length === 0) {
    for (const t of pl.tracks) {
      const titleClean = (t.title || '')
        .replace(/\(.*?\)|\[.*?\]/g, '')
        .replace(/^\d+[\.\-\s]+/, '')
        .trim();
      if (titleClean && !seenTerms.has(titleClean.toLowerCase())) {
        seenTerms.add(titleClean.toLowerCase());
        searchTerms.push(titleClean);
      }
      if (searchTerms.length >= 3) break;
    }
  }

  try {
    const suggestions = [];
    const seenTrackIds = new Set();

    for (const term of searchTerms) {
      let results = [];
      try {
        results = await queryItunesJsonp(term, 8);
      } catch {
        const res = await fetch(
          `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&entity=song&limit=8`
        );
        if (res.ok) {
          const data = await res.json();
          results = data.results || [];
        }
      }

      for (const item of results) {
        if (!item.trackName || !item.artistName) continue;
        if (seenTrackIds.has(item.trackId)) continue;
        seenTrackIds.add(item.trackId);

        const key = `${item.trackName.toLowerCase()}|${item.artistName.toLowerCase()}`;
        if (existingTitles.has(key)) continue;

        suggestions.push({
          title: item.trackName,
          artist: item.artistName,
          previewUrl: item.previewUrl || ''
        });

        if (suggestions.length >= 8) break;
      }
      if (suggestions.length >= 8) break;
    }

    if (suggestions.length === 0) {
      statusEl.textContent = 'No new recommendations found for these tracks.';
      return;
    }

    statusEl.classList.add('hidden');

    suggestions.forEach((song, idx) => {
      const row = document.createElement('div');
      row.className = 'recommend-row';
      row.innerHTML = `
        <div class="recommend-info">
          <span class="recommend-num">${idx + 1}.</span>
          <span class="recommend-text">${escapeHtml(song.title)} - ${escapeHtml(song.artist)}</span>
        </div>
        <button type="button" class="recommend-preview-btn" ${song.previewUrl ? '' : 'disabled'}>
          ${song.previewUrl ? 'Preview' : 'No Sample'}
        </button>
      `;

      const previewBtn = row.querySelector('.recommend-preview-btn');
      if (song.previewUrl) {
        previewBtn.addEventListener('click', () => {
          if (activePreviewBtn === previewBtn && !previewAudio.paused) {
            stopPreviewAudio();
            return;
          }

          if (!audio.paused) {
            audio.pause();
            updatePlayPauseIcon(false);
          }

          stopPreviewAudio();
          activePreviewBtn = previewBtn;
          previewBtn.textContent = 'Stop';
          previewBtn.classList.add('playing');
          previewAudio.src = song.previewUrl;
          previewAudio.play().catch(() => {
            stopPreviewAudio();
            showToast('Feature requires a Wifi Connection');
          });
        });
      }

      listEl.appendChild(row);
    });
  } catch (err) {
    console.error('Recommendation error:', err);
    statusEl.textContent = 'Feature requires a Wifi Connection';
    showToast('Feature requires a Wifi Connection');
  }
}

previewAudio.addEventListener('ended', stopPreviewAudio);

function closeRecommendationsModal() {
  stopPreviewAudio();
  const modal = document.getElementById('recommend-modal');
  if (modal) modal.classList.add('hidden');
}

// --- Manual App Upgrade (Replaces Swipe Pull-to-Refresh) ---
async function upgradeApp() {
  if (!navigator.onLine) {
    showToast('Connect to Wi-Fi to check for app upgrades.');
    return;
  }

  showToast('Checking for app upgrades...');

  try {
    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      for (const reg of registrations) {
        await reg.update();
      }
    }

    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    }

    showToast('Upgrading app...');
    setTimeout(() => {
      window.location.reload();
    }, 600);
  } catch (err) {
    console.error('Upgrade error:', err);
    window.location.reload();
  }
}

// --- Playback & Media Session ---
function startPlaylistPlayback(playlistId, startIndex = 0, shuffle = false) {
  stopPreviewAudio();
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
  stopPreviewAudio();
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
    showToast(`Audio file missing for "${track.title}". Re-import your music folder to link it.`);
    playNext();
    return;
  }

  if (activeObjectUrl) {
    URL.revokeObjectURL(activeObjectUrl);
  }
  activeObjectUrl = URL.createObjectURL(record.blob);

  audio.src = activeObjectUrl;
  playerTitle.textContent = track.title;
  playerArtist.textContent = track.artist;
  if (currentTimeLabel) currentTimeLabel.textContent = '0:00';
  if (durationLabel) durationLabel.textContent = formatDuration(track.duration);
  progressBar.value = 0;
  miniPlayer.classList.remove('hidden');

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
    stopPreviewAudio();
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

// --- Delegated & Direct Event Listeners ---
document.addEventListener('click', (e) => {
  if (e.target.closest('#recommend-btn')) {
    openRecommendationsModal();
  } else if (e.target.closest('#close-recommend-btn')) {
    closeRecommendationsModal();
  } else if (e.target.closest('#upgrade-app-btn')) {
    upgradeApp();
  }
});

document.getElementById('back-btn')?.addEventListener('click', goHome);
document.getElementById('quick-play-btn')?.addEventListener('click', quickPlayAll);

// Export & Import Playlist Backup
document.getElementById('export-backup-btn')?.addEventListener('click', exportPlaylistsBackup);

document.getElementById('import-backup-btn')?.addEventListener('click', () => {
  if (backupFileInput) {
    backupFileInput.value = '';
    backupFileInput.click();
  }
});

backupFileInput?.addEventListener('change', (e) => {
  if (e.target.files && e.target.files.length > 0) {
    importPlaylistsBackup(e.target.files[0]);
  }
});

// Add songs (multi-select) inside playlist
document.getElementById('add-songs-btn')?.addEventListener('click', () => {
  fileInputMulti.value = '';
  fileInputMulti.click();
});

fileInputMulti?.addEventListener('change', (e) => {
  if (e.target.files && e.target.files.length > 0) {
    importFilesToPlaylist(e.target.files, currentPlaylistId);
  }
});

// Add entire folder inside playlist or from home header
document.getElementById('add-folder-btn')?.addEventListener('click', () => {
  folderInput.value = '';
  folderInput.click();
});

document.getElementById('import-folder-home-btn')?.addEventListener('click', () => {
  folderInput.value = '';
  folderInput.click();
});

folderInput?.addEventListener('change', (e) => {
  if (e.target.files && e.target.files.length > 0) {
    importFilesToPlaylist(e.target.files, currentPlaylistId);
  }
});

// Create Playlist Modal
document.getElementById('new-playlist-fab')?.addEventListener('click', () => {
  newPlaylistNameInput.value = '';
  createModal.classList.remove('hidden');
  newPlaylistNameInput.focus();
});

document.getElementById('cancel-create-btn')?.addEventListener('click', () => {
  createModal.classList.add('hidden');
});

iconPicker?.addEventListener('click', (e) => {
  const btn = e.target.closest('.icon-opt');
  if (!btn) return;
  iconPicker.querySelectorAll('.icon-opt').forEach((b) => b.classList.remove('selected'));
  btn.classList.add('selected');
  selectedIcon = btn.dataset.icon;
});

document.getElementById('confirm-create-btn')?.addEventListener('click', () => {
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

newPlaylistNameInput?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    document.getElementById('confirm-create-btn').click();
  }
});

// Rename & Delete Playlist
document.getElementById('rename-playlist-btn')?.addEventListener('click', () => {
  const pl = playlists.find((p) => p.id === currentPlaylistId);
  if (!pl) return;
  renamePlaylistInput.value = pl.name;
  renameModal.classList.remove('hidden');
  renamePlaylistInput.focus();
});

document.getElementById('cancel-rename-btn')?.addEventListener('click', () => {
  renameModal.classList.add('hidden');
});

document.getElementById('confirm-rename-btn')?.addEventListener('click', () => {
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

renamePlaylistInput?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    document.getElementById('confirm-rename-btn').click();
  }
});

document.getElementById('delete-playlist-btn')?.addEventListener('click', () => {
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

// Search Toggle
document.getElementById('toggle-search-btn')?.addEventListener('click', () => {
  searchBar.classList.toggle('hidden');
  if (!searchBar.classList.contains('hidden')) {
    songSearchInput.focus();
  } else {
    searchQuery = '';
    songSearchInput.value = '';
    renderPlaylistDetail();
  }
});

songSearchInput?.addEventListener('input', (e) => {
  searchQuery = e.target.value;
  renderPlaylistDetail();
});

// Audio & Player Controls
playPauseBtn?.addEventListener('click', togglePlayPause);
nextBtn?.addEventListener('click', playNext);
prevBtn?.addEventListener('click', playPrev);

audio.addEventListener('ended', playNext);
audio.addEventListener('loadedmetadata', () => {
  if (durationLabel && audio.duration) {
    durationLabel.textContent = formatDuration(audio.duration);
  }
});
audio.addEventListener('timeupdate', () => {
  if (!audio.duration) return;
  progressBar.value = (audio.currentTime / audio.duration) * 100;
  if (currentTimeLabel) {
    currentTimeLabel.textContent = formatDuration(audio.currentTime);
  }
  if (durationLabel) {
    durationLabel.textContent = formatDuration(audio.duration);
  }
});

progressBar?.addEventListener('input', () => {
  if (!audio.duration) return;
  audio.currentTime = (progressBar.value / 100) * audio.duration;
});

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
