// Runs in youtube.com / music.youtube.com tabs. Reads what's playing and
// reports it to the background worker whenever it changes.
//
// Primary source is the Media Session metadata YouTube sets for the OS media
// controls (title/artist/artwork) — far more stable than scraping the DOM.
// Play state and position come from the <video> element: in the page, or in
// a pop-out (Document Picture-in-Picture) window YouTube moved it into. With
// no <video> at all, the Media Session's playback state stands in. The video
// id comes from the URL — or, on pages without ?v= (YouTube's mini player
// keeps playing while you browse), from the cover image's address.
//
// Not everything that plays is something you opened: resting the pointer on
// a thumbnail plays a muted preview, which also takes over the Media Session
// (1.4 — the owner: "I no open YouTube then play itself"). Previews are left
// out, and so is their title.

;(() => {
  const isMusic = location.hostname === 'music.youtube.com'
  const ID = /^[A-Za-z0-9_-]{11}$/
  // YouTube's own muted players: a thumbnail's hover preview, the home page's ad
  const PREVIEW = '#inline-preview-player, ytd-video-preview, #masthead-ad'
  const isPreview = (el) => !!el?.closest?.(PREVIEW)
  let last = ''
  let previewTitle = '' // the Media Session title a preview put up (it stays after the preview)
  let own = null // the real player's last details, for while a preview has taken the Media Session

  function urlId() {
    const u = new URL(location.href)
    const v = u.searchParams.get('v')
    if (v && ID.test(v)) return v
    return u.pathname.match(/^\/(?:shorts|live)\/([A-Za-z0-9_-]{11})/)?.[1] ?? ''
  }
  function artId(md) {
    for (const a of md?.artwork ?? []) {
      const t = String(a.src).match(/\/vi(?:_webp)?\/([A-Za-z0-9_-]{11})\//)
      if (t) return t[1]
    }
    return ''
  }

  // the page's videos plus any in a pop-out window
  function allVideos() {
    let vids = [...document.querySelectorAll('video')]
    try {
      const pip = window.documentPictureInPicture?.window
      if (pip) vids = vids.concat([...pip.document.querySelectorAll('video')])
    } catch { /* no pop-out */ }
    return vids
  }
  const going = (v) => !v.paused && !v.ended

  function notePreview() {
    const t = navigator.mediaSession?.metadata?.title
    if (t && t !== own?.title) previewTitle = t
  }

  function read() {
    const all = allVideos()
    const previews = all.filter(isPreview)
    const vids = all.filter((v) => !isPreview(v))
    const video = vids.find(going) || vids.find((v) => v.readyState > 0) || null
    if (previews.some(going)) notePreview()
    const state = navigator.mediaSession?.playbackState
    const here = urlId()
    // is the Media Session about this page's video, or a preview's? On a
    // watch page its cover names the video; elsewhere by the title noted above
    let md = navigator.mediaSession?.metadata ?? null
    if (md && (here ? artId(md) && artId(md) !== here : md.title === previewTitle)) md = null
    // no <video> anywhere: only trust a Media Session that says what it's doing
    if (!video && (previews.length || !(md && (state === 'playing' || state === 'paused')))) { own = null; return null }
    let info
    if (!md && own && (!here || own.videoId === here)) info = own
    else {
      const id = here || artId(md)
      const title = md?.title || (id ? document.title.replace(/^\(\d+\)\s*/, '').replace(/\s*-\s*YouTube( Music)?$/, '') : '')
      if (!title) return null
      const art = md?.artwork?.length ? md.artwork[md.artwork.length - 1].src : id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : ''
      info = { videoId: id, title, artist: md?.artist || '', artwork: art }
      if (md) own = info
    }
    return {
      ...info,
      source: isMusic ? 'music' : 'youtube',
      playing: video ? !video.paused && !video.ended : state === 'playing',
      // Rounded so progress ticks alone don't trigger a report every poll.
      position: video ? Math.floor(video.currentTime || 0) : 0,
      duration: video && Number.isFinite(video.duration) ? Math.floor(video.duration) : 0,
    }
  }

  // Ads play in the same <video> and take over the Media Session metadata;
  // both sites flag the player with `ad-showing` while one runs.
  const adShowing = () => !!document.querySelector('.html5-video-player.ad-showing')

  function send(state) {
    try {
      chrome.runtime.sendMessage({ type: 'np-state', state })
    } catch {
      // Extension was reloaded/removed — this orphaned script should stop.
      clearInterval(timer)
    }
  }

  function report(force) {
    if (adShowing()) return // keep showing the song, not the ad
    let state
    try { state = read() } catch { state = null }
    // Compare without position — position only matters on play/pause/seek.
    const key = JSON.stringify(state && { ...state, position: undefined })
    if (!force && key === last) return
    last = key
    send(state)
  }

  // Media events don't bubble, but capture catches them on any <video> —
  // in the page and in a pop-out window when YouTube opens one.
  const EVENTS = ['play', 'pause', 'seeked', 'ended', 'loadedmetadata', 'emptied']
  const onMedia = (e) => { if (isPreview(e.target)) notePreview(); report(true) }
  const listen = (doc) => { for (const ev of EVENTS) doc.addEventListener(ev, onMedia, true) }
  listen(document)
  try {
    window.documentPictureInPicture?.addEventListener('enter', (e) => {
      try { listen(e.window.document) } catch { /* closed already */ }
      report(true)
    })
  } catch { /* browser without pop-out windows */ }
  // SPA navigations (next song, clicking another video) change URL/metadata
  // without a page load — a light poll picks those up.
  const timer = setInterval(() => report(false), 2000)
  // Leaving YouTube in this tab (another site, a reload): nothing plays here
  // any more. Closing the tab was the only thing that cleared it before, so
  // Today went on "playing" it. Coming Back to a kept page reports again.
  window.addEventListener('pagehide', () => { last = ''; send(null) })
  window.addEventListener('pageshow', (e) => { if (e.persisted) report(true) })
  // the background worker has nothing from this tab (Chrome just started, …)
  chrome.runtime.onMessage.addListener((msg) => { if (msg?.type === 'np-report') report(true) })
  report(true)
})()
