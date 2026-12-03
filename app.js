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
    <div style="width:100%;max-width:420px;max-height:82vh;display:flex;flex-direction:column;background:#111827;border:1px solid rgba(59,130,246,0.4);border-radius:20px;padding:20px;color:#f8fafc;box-shadow:0 20px 50px rgba(0,0,0,0.75);">
      <h3 style="font-size:1.18rem;font-weight:700;text-align:center;margin:0 0 4px;">Recommended Songs</h3>
      <p id="bw-rec-subtitle" style="font-size:0.84rem;color:#94a3b8;text-align:center;margin:0 0 14px;">Based on your playlist (via Wi-Fi)</p>
      <div id="bw-rec-status" style="text-align:center;padding:24px 12px;color:#93c5fd;font-size:0.95rem;">Loading recommendations...</div>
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

function fetchItunesJsonp(term, limit = 10) {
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
  const statusEl = overlay.querySelector('#bw-rec-status');
  const listEl = overlay.querySelector('#bw-rec-list');

  overlay.style.display = 'flex';
  listEl.innerHTML = '';
  listEl.style.display = 'none';
  statusEl.style.display = 'block';

  const pl = playlists.find((p) => p.id === currentPlaylistId);
  if (!pl || pl.tracks.length === 0) {
    statusEl.textContent = 'Add a few songs to this playlist first to get recommendations.';
    return;
  }

  if (!navigator.onLine) {
    statusEl.textContent = 'Feature requires a Wifi Connection';
    return;
  }

  statusEl.textContent = 'Finding song recommendations...';

  try {
    const terms = [];
    const shuffled = [...pl.tracks].sort(() => Math.random() - 0.5);

    for (const t of shuffled) {
      const cleanArtist = cleanTrackString(t.artist);
      const cleanTitle = cleanTrackString(t.title);

      if (cleanArtist && cleanArtist.toLowerCase() !== 'local audio') {
        terms.push(cleanArtist);
      } else if (cleanTitle) {
        terms.push(cleanTitle);
      }
      if (terms.length >= 3) break;
    }

    if (terms.length === 0) {
      terms.push('top hits');
    }

    const existingTitles = new Set(
      pl.tracks.map((t) => cleanTrackString(t.title).toLowerCase())
    );

    const suggestions = [];
    const seenKeys = new Set();

    for (const term of terms) {
      let results = await fetchItunesJsonp(term, 10);

      if (results.length === 0) {
        try {
          const res = await fetch(
            `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&entity=song&limit=10`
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
      statusEl.textContent = 'No new recommendations found right now. Try again on Wi-Fi.';
      return;
    }

    statusEl.style.display = 'none';
    listEl.style.display = 'flex';

    suggestions.forEach((song, idx) => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:12px;background:rgba(16,24,39,0.9);border:1px solid rgba(59,130,246,0.22);';

      row.innerHTML = `
        <div style="flex:1;min-width:0;font-size:0.9rem;font-weight:500;color:#f8fafc;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
          ${idx + 1}. ${escapeHtml(song.title)} - ${escapeHtml(song.artist)}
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
