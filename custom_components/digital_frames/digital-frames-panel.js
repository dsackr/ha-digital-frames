/**
 * Digital Frames Panel (web component: fraimic-panel)
 * Sidebar panel that auto-discovers configured frames and lets you send
 * images to any of them — no manual card configuration required.
 */

(function () {
  'use strict';

  // Bump when user-visible panel copy/layout changes (handoff / cache check).
  const PANEL_VERSION = '0.13.2';

  // Mirrors library.py's DEFAULT_ALBUM -- every photo belongs to this album
  // unless/until it's reorganized elsewhere; can't be renamed or deleted.
  const DEFAULT_ALBUM = 'Images';

  // Mirrors const.py's SCENE_PACK_RAW_BASE -- scene pack cover art is public
  // content, so the browser fetches it directly instead of proxying through
  // a Fraimic endpoint.
  const SCENE_PACK_RAW_BASE = 'https://raw.githubusercontent.com/dsackr/ha-digital-frames-expansion-packs/main';

  // Labels for known Gallery category tags. The Gallery tab derives which
  // collection tiles to show from the tags in the remote pack catalog.
  // Content platform Phase 1: user-facing "Gallery" / "Live" (internal tab
  // ids still 'addons' / 'xotd' until a later rename PR).
  const PACK_CATEGORIES = {
    famous_artists: { label: 'Famous Artists' },
    nature: { label: 'Nature' },
    architecture: { label: 'Architecture' },
    seasons: { label: 'Seasons & Holidays' },
    history: { label: 'History' },
    speed: { label: 'Speed' },
  };
  const PACK_CATEGORY_ORDER = [
    'famous_artists',
    'nature',
    'architecture',
    'seasons',
    'history',
    'speed',
  ];

  // -------------------------------------------------------------------------
  // Styles
  // -------------------------------------------------------------------------

  const CSS = `
    :host {
      display: block;
      padding: 24px;
      background: var(--primary-background-color);
      min-height: 100%;
      box-sizing: border-box;
      container-type: inline-size;
      container-name: df-panel;
    }

    /* ---- tab bar ---- */
    .tab-bar {
      position: sticky;
      top: 0;
      z-index: 10;
      display: flex;
      gap: 4px;
      background: var(--card-background-color, #fff);
      border-bottom: 1px solid var(--divider-color, rgba(0,0,0,.12));
      margin: -24px -24px 20px;
      padding: 0 24px;
    }
    .tab-btn {
      flex: 0 0 auto;
      padding: 12px 20px;
      border: none;
      background: transparent;
      font-size: 14px;
      font-weight: 500;
      color: var(--secondary-text-color);
      cursor: pointer;
      border-bottom: 2px solid transparent;
      transition: color .15s ease, border-color .15s ease;
    }
    .tab-btn:hover:not(.active) { color: var(--primary-text-color); }
    .tab-btn.active {
      color: var(--primary-color, #3b82f6);
      border-bottom-color: var(--primary-color, #3b82f6);
    }
    .tab-content { display: none; }
    .tab-content.active { display: block; }

    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
      gap: 12px;
    }

    /* Full-width group labels inside a .grid/.lib-grid -- see
       _buildSectionHeader/_buildSectionEmpty. */
    .section-header {
      grid-column: 1 / -1;
      font-size: 12px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: .04em;
      color: var(--secondary-text-color);
      padding-bottom: 4px;
      margin-top: 4px;
      border-bottom: 1px solid var(--divider-color, #e2e8f0);
    }
    .section-header:first-child { margin-top: 0; }
    .section-empty {
      grid-column: 1 / -1;
      text-align: center;
      padding: 16px 8px 24px;
      color: var(--secondary-text-color);
    }
    .section-empty-icon { font-size: 24px; margin-bottom: 4px; }
    .section-empty-title { font-size: 13px; font-weight: 600; color: var(--primary-text-color); }
    .section-empty-body { font-size: 12px; max-width: 420px; margin: 4px auto 0; }

    .card {
      background: var(--card-background-color, #fff);
      border-radius: var(--ha-card-border-radius, 12px);
      padding: 20px;
      box-shadow: var(--ha-card-box-shadow, 0 2px 6px rgba(0,0,0,.1));
    }
    .card.deep-link-highlight,
    .wall-tile.deep-link-highlight {
      outline: 3px solid var(--primary-color, #03a9f4);
      outline-offset: 2px;
      transition: outline-color 0.3s ease;
    }
    .card.frame-tile {
      padding: 10px;
    }

    /* ---- frame tile ---- */
    .frame-row {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .frame-icon {
      width: 32px; height: 32px;
      border-radius: 8px;
      background: var(--primary-color, #3b82f6);
      color: #fff;
      display: flex; align-items: center; justify-content: center;
      flex-shrink: 0;
      overflow: hidden;
    }
    .frame-icon img {
      width: 100%; height: 100%;
      object-fit: cover;
    }
    .frame-orientation-select {
      flex: 0 0 auto;
      max-width: 88px;
      font-size: 10px;
      color: var(--secondary-text-color);
      background: var(--card-background-color, #fff);
      border: 1px solid var(--divider-color, #e2e8f0);
      border-radius: 6px;
      padding: 2px 4px;
    }
    .frame-host-link {
      flex: 0 0 auto;
      width: 26px; height: 26px;
      border-radius: 50%;
      display: flex; align-items: center; justify-content: center;
      color: var(--secondary-text-color);
      text-decoration: none;
      transition: background .15s ease, color .15s ease;
    }
    .frame-host-link:hover {
      background: var(--secondary-background-color, #e2e8f0);
      color: var(--primary-text-color);
    }
    .frame-action-btn {
      flex: 0 0 auto;
      width: 26px; height: 26px;
      border-radius: 50%;
      display: inline-flex; align-items: center; justify-content: center;
      color: var(--secondary-text-color);
      background: transparent;
      border: none;
      cursor: pointer;
      padding: 0;
      transition: background .15s ease, color .15s ease;
    }
    .frame-action-btn:hover {
      background: var(--secondary-background-color, #e2e8f0);
      color: var(--primary-text-color);
    }
    .frame-action-btn.loading svg {
      animation: spin 1s linear infinite;
    }
    @keyframes spin {
      to { transform: rotate(360deg); }
    }
    .frame-meta { flex: 1; min-width: 0; }
    .frame-name {
      font-size: 13px;
      font-weight: 600;
      color: var(--primary-text-color);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .frame-status {
      font-size: 11px;
      color: var(--secondary-text-color);
      margin-top: 2px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .frame-origin-clone {
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 0.02em;
      color: var(--warning-color, #b45309);
    }
    .dot-on  { color: var(--success-color,  #16a34a); }
    .dot-off { color: var(--error-color,    #dc2626); }
    .preview-name {
      padding: 4px 8px;
      font-size: 11px;
      color: var(--secondary-text-color);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    /* ---- buttons ---- */
    .btns {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    /* Live skill cards are interactive and taller than art packs. Grid
       neighbors paint later and sit on top — bottom-of-card Delete was
       unclickable "under" the next tile. Raise the focused/hovered card
       and put Delete in the header so it never lives under a neighbor. */
    .schedule-card-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 14px 18px;
      margin-bottom: 10px;
      gap: 16px;
      background: var(--card-background-color, #fff);
      border: 1px solid var(--divider-color, rgba(0, 0, 0, 0.12));
      border-radius: var(--ha-card-border-radius, 12px);
      box-shadow: var(--ha-card-box-shadow, 0 1px 3px rgba(0, 0, 0, 0.05));
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }
    .schedule-card-row:hover {
      border-color: var(--primary-color, #03a9f4);
    }
    .skill-card {
      position: relative;
      z-index: 0;
      overflow: visible;
    }
    .skill-card:hover,
    .skill-card:focus-within {
      z-index: 5;
    }
    .skill-card-header {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      margin-bottom: 2px;
    }
    .skill-card-header .scene-card-title {
      flex: 1;
      min-width: 0;
    }
    .skill-card-header .skill-delete-btn {
      flex: 0 0 auto;
      width: auto;
      min-width: 36px;
      padding: 6px 10px;
      margin: -4px -4px 0 0;
    }
    .skill-card .btns-primary,
    .skill-card .btns-secondary {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .skill-card .btns-secondary { margin-top: 6px; }
    .skill-card .btns-primary button,
    .skill-card .btns-secondary button {
      flex: 1 1 calc(50% - 4px);
      min-width: 0;
    }
    /* Wider tiles so frame select + actions aren't crushed into neighbors. */
    .lib-grid.skill-grid {
      grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
      align-items: start;
    }
    button {
      flex: 1;
      min-width: 0;
      padding: 9px 12px;
      border: none;
      border-radius: 8px;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      transition: opacity .15s, transform .1s;
    }
    button:active:not(:disabled) { transform: scale(.97); }
    button:disabled { opacity: .45; cursor: default; }

    .btn-primary {
      background: var(--primary-color, #3b82f6);
      color: #fff;
    }
    .btn-ghost {
      background: var(--secondary-background-color, #e2e8f0);
      color: var(--primary-text-color);
      flex: 0 0 auto;
      padding-left: 14px;
      padding-right: 14px;
    }
    .btn-ghost.active {
      background: var(--primary-color, #03a9f4);
      color: #fff;
    }

    /* ---- feedback ---- */
    .feedback {
      display: none;
      margin-top: 8px;
      padding: 8px 12px;
      border-radius: 8px;
      border-left: 3px solid transparent;
      font-size: 12px;
      line-height: 1.4;
      width: fit-content;
      max-width: 100%;
      box-sizing: border-box;
    }
    .feedback.ok {
      background: rgba(22,163,74,.08);
      border-left-color: var(--success-color, #16a34a);
      color: var(--success-color, #15803d);
    }
    .feedback.err {
      background: rgba(220,38,38,.08);
      border-left-color: var(--error-color, #dc2626);
      color: var(--error-color, #b91c1c);
    }

    /* ---- wall offer banner ---- */
    .wall-offer-banner {
      display: none;
      margin-top: 12px;
      margin-bottom: 12px;
      padding: 10px 14px;
      background: rgba(59, 130, 246, 0.08); /* light blue accent */
      border: 1px solid rgba(59, 130, 246, 0.2);
      border-radius: 8px;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      animation: wallOfferFadeIn .3s ease;
      font-size: 13px;
    }
    @keyframes wallOfferFadeIn {
      from { opacity: 0; transform: translateY(-4px); }
      to { opacity: 1; transform: translateY(0); }
    }

    /* ---- empty state ---- */
    .empty {
      text-align: center;
      padding: 56px 24px;
      color: var(--secondary-text-color);
    }
    .empty-icon {
      width: 56px;
      height: 56px;
      margin: 0 auto 16px;
      border-radius: 50%;
      background: var(--secondary-background-color, #e2e8f0);
      color: var(--secondary-text-color);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 24px;
    }
    .empty h2 { margin: 0 0 8px; font-size: 16px; font-weight: 600; color: var(--primary-text-color); }
    .empty p  { margin: 0 auto; max-width: 420px; font-size: 13px; line-height: 1.6; }

    /* ---- library ---- */
    .lib-toolbar {
      display: flex;
      align-items: center;
      gap: 14px;
      margin-bottom: 20px;
      flex-wrap: wrap;
    }
    .lib-toolbar-actions {
      display: flex;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
      margin-left: auto;
    }
    .lib-backend {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 13px;
      color: var(--secondary-text-color);
      flex: 1;
      min-width: 0;
    }
    .lib-backend select, .lib-card select, .lib-breadcrumb select {
      padding: 6px 8px;
      border-radius: 6px;
      border: 1px solid var(--divider-color, rgba(0,0,0,.15));
      background: var(--card-background-color, #fff);
      color: var(--primary-text-color);
      font-size: 13px;
    }
    .backend-config {
      margin: 4px 0 16px;
    }
    .backend-form {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .backend-form input[type="text"], .backend-form input[type="password"] {
      flex: 1;
      min-width: 180px;
      padding: 7px 10px;
      border-radius: 6px;
      border: 1px solid var(--divider-color, rgba(0,0,0,.15));
      background: var(--card-background-color, #fff);
      color: var(--primary-text-color);
      font-size: 13px;
    }
    .muted {
      font-size: 12px;
      color: var(--secondary-text-color);
      margin: 6px 0 0;
      line-height: 1.5;
    }
    .muted code {
      background: var(--secondary-background-color, #f1f5f9);
      padding: 2px 5px;
      border-radius: 4px;
      font-size: 11px;
      word-break: break-all;
    }
    .lib-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
      gap: 20px;
    }
    .lib-thumb {
      position: relative;
      border-radius: 8px;
      overflow: hidden;
      background: var(--secondary-background-color, #f1f5f9);
      margin-bottom: 10px;
      height: 160px;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }
    .lib-thumb img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .lib-card .btns select { flex: 1; }
    .lib-card .btns + .btns { margin-top: 6px; }

    /* ---- library multi-select ---- */
    .lib-select-check {
      position: absolute;
      top: 8px;
      right: 8px;
      width: 22px;
      height: 22px;
      border-radius: 50%;
      background: rgba(15,23,42,.55);
      color: #fff;
      font-size: 12px;
      display: flex;
      align-items: center;
      justify-content: center;
      opacity: 0;
    }
    .lib-card.selected .lib-select-check {
      opacity: 1;
      background: var(--primary-color, #3b82f6);
    }
    .lib-card.selectable { cursor: pointer; }
    .lib-card.selected { outline: 2px solid var(--primary-color, #3b82f6); outline-offset: 2px; }
    .lib-select-count {
      font-size: 13px;
      color: var(--secondary-text-color);
    }

    /* ---- albums ---- */
    .lib-breadcrumb {
      display: none;
      align-items: center;
      gap: 10px;
      margin-bottom: 16px;
    }
    .lib-breadcrumb button {
      flex: 0 0 auto;
      padding: 6px 12px;
      border-radius: 8px;
      background: var(--secondary-background-color, #e2e8f0);
      color: var(--primary-text-color);
      border: none;
      font-size: 13px;
      cursor: pointer;
    }
    .lib-breadcrumb-title {
      font-size: 15px;
      font-weight: 600;
      color: var(--primary-text-color);
    }
    .album-tile { cursor: pointer; }
    .album-name {
      font-size: 14px;
      font-weight: 600;
      color: var(--primary-text-color);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      cursor: pointer;
    }
    .album-count {
      font-size: 12px;
      color: var(--secondary-text-color);
      margin-top: 2px;
    }
    .album-tile-actions {
      display: flex;
      gap: 6px;
      margin-top: 10px;
    }
    .album-tile-actions button {
      flex: 1;
      padding: 6px;
      font-size: 12px;
    }

    /* ---- simple modal (upload / album picker) ---- */
    .modal-overlay {
      position: fixed;
      inset: 0;
      background: rgba(15, 23, 42, .5);
      z-index: 1100;
      display: none;
      align-items: center;
      justify-content: center;
      padding: 16px;
      box-sizing: border-box;
    }
    .modal-box {
      background: var(--card-background-color, #fff);
      border-radius: var(--ha-card-border-radius, 12px);
      padding: 20px;
      width: 100%;
      max-width: 380px;
      max-height: 80vh;
      overflow-y: auto;
      box-shadow: 0 10px 40px rgba(0,0,0,.3);
      box-sizing: border-box;
    }
    .modal-box h3 {
      margin: 0 0 14px;
      font-size: 16px;
      color: var(--primary-text-color);
    }
    .modal-row { margin-bottom: 12px; }
    .modal-row label {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 13px;
      color: var(--primary-text-color);
      margin-bottom: 4px;
      font-weight: 500;
    }
    .modal-row select, .modal-row input[type="text"], .modal-row input[type="number"] {
      width: 100%;
      padding: 8px 10px;
      border-radius: 8px;
      border: 1px solid var(--divider-color, rgba(0,0,0,.15));
      background: var(--card-background-color, #fff);
      color: var(--primary-text-color);
      font-size: 13px;
      box-sizing: border-box;
    }
    .modal-row input:disabled, .modal-row select:disabled {
      opacity: 1;
      color: var(--primary-text-color);
      background: var(--secondary-background-color, rgba(127,127,127,.12));
      border-color: var(--divider-color, rgba(0,0,0,.12));
      cursor: not-allowed;
    }
    .modal-row.flow-field-disabled label {
      color: var(--primary-text-color);
      opacity: 0.85;
    }
    .flow-help-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 16px;
      height: 16px;
      padding: 0;
      border-radius: 50%;
      border: 1px solid var(--secondary-text-color, #888);
      background: transparent;
      color: var(--secondary-text-color, #888);
      font-size: 11px;
      font-weight: 700;
      line-height: 1;
      cursor: pointer;
      flex: 0 0 auto;
    }
    .flow-help-btn:hover, .flow-help-btn[aria-expanded="true"] {
      border-color: var(--primary-color, #3b82f6);
      color: var(--primary-color, #3b82f6);
    }
    .flow-help-pop {
      display: none;
      margin-top: 6px;
      padding: 8px 10px;
      border-radius: 8px;
      background: var(--secondary-background-color, rgba(127,127,127,.12));
      border: 1px solid var(--divider-color, rgba(0,0,0,.12));
      color: var(--primary-text-color);
      font-size: 12px;
      line-height: 1.4;
      font-weight: 400;
    }
    .flow-help-pop.open { display: block; }
    #upload-modal-files {
      display: block;
      width: 100%;
      font-size: 12px;
      color: var(--primary-text-color);
    }
    .modal-file-summary {
      font-size: 12px;
      color: var(--secondary-text-color);
      margin-top: 6px;
    }
    .modal-actions { display: flex; gap: 8px; margin-top: 16px; }
    .album-checklist {
      max-height: 220px;
      overflow-y: auto;
      margin-bottom: 12px;
    }
    .album-checklist label {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 6px 0;
      font-size: 13px;
      color: var(--primary-text-color);
    }

    /* ---- image picker (Create Album) ---- */
    .image-picker-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(70px, 1fr));
      gap: 8px;
      max-height: 280px;
      overflow-y: auto;
      padding: 4px;
      border: 1px solid var(--divider-color, rgba(0,0,0,.12));
      border-radius: 8px;
    }
    .image-picker-cell {
      position: relative;
      height: 70px;
      border-radius: 6px;
      overflow: hidden;
      cursor: pointer;
      border: 2px solid transparent;
    }
    .image-picker-thumb {
      position: absolute;
      inset: 0;
      background: var(--secondary-background-color, #f1f5f9);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 16px;
    }
    .image-picker-thumb img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .image-picker-cell.selected {
      border-color: var(--primary-color, #3b82f6);
    }
    .image-picker-check {
      position: absolute;
      top: 3px;
      right: 3px;
      width: 18px;
      height: 18px;
      border-radius: 50%;
      background: rgba(15,23,42,.55);
      color: #fff;
      font-size: 11px;
      display: flex;
      align-items: center;
      justify-content: center;
      opacity: 0;
    }
    .image-picker-cell.selected .image-picker-check {
      opacity: 1;
      background: var(--primary-color, #3b82f6);
    }

    /* ---- scenes ---- */
    .scene-card-title {
      font-size: 15px;
      font-weight: 600;
      color: var(--primary-text-color);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .scene-card-summary {
      font-size: 12px;
      color: var(--secondary-text-color);
      margin-top: 3px;
    }

    /* ---- walls (the Scenes tab's layout + preview canvas) ---- */
    .wall-layout-row {
      display: flex;
      gap: 16px;
      align-items: flex-start;
      /* Cap the row's width so ultra-wide monitors don't stretch the
         canvas into a mostly-empty ribbon -- the canvas already scrolls
         (see .wall-canvas overflow) for layouts wider than this. */
      max-width: 1200px;
    }
    .wall-palette {
      flex: 0 0 160px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 8px;
      background: var(--card-background-color, #fff);
      border-radius: var(--ha-card-border-radius, 12px);
      min-height: 400px;
      box-sizing: border-box;
    }
    .wall-palette-item {
      padding: 8px 10px;
      border-radius: 6px;
      background: var(--secondary-background-color, #f1f5f9);
      color: var(--primary-text-color);
      cursor: grab;
      font-size: 12px;
      touch-action: none;
    }
    .wall-canvas {
      position: relative;
      flex: 1 1 auto;
      min-height: 400px;
      background-color: var(--secondary-background-color, #f8fafc);
      background-image:
        linear-gradient(to right, rgba(0,0,0,.06) 1px, transparent 1px),
        linear-gradient(to bottom, rgba(0,0,0,.06) 1px, transparent 1px);
      background-size: 20px 20px;
      border-radius: var(--ha-card-border-radius, 12px);
      border: 1px dashed var(--divider-color, rgba(0,0,0,.2));
      overflow: auto;
      box-sizing: border-box;
      /* Owns pan/zoom pointer gestures itself (see _wallMaybeBeginPan) --
         without this, touch drags fight the browser's own scroll/pinch. */
      touch-action: none;
    }
    .wall-canvas.panning {
      cursor: grabbing;
    }
    /* The sole child of .wall-canvas -- every tile/background lives inside
       this, and only this is what CSS-scales for zoom (transform-origin
       0 0 so scaling grows down/right, matching scroll direction). Screen
       <-> logical wall-canvas-px conversions all divide/multiply by the
       current zoom -- see _wallToLogical / _applyWallZoom. */
    .wall-zoom-layer {
      position: relative;
      transform-origin: 0 0;
    }
    .wall-zoom-controls {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      margin-left: auto;
    }
    .wall-zoom-controls .btn-ghost {
      padding: 4px 10px;
    }
    .wall-zoom-label {
      font-size: 12px;
      color: var(--secondary-text-color);
      min-width: 38px;
      text-align: center;
      user-select: none;
    }
    .wall-tile {
      position: absolute;
      border-radius: 4px;
      overflow: hidden;
      background: var(--card-background-color, #fff);
      box-shadow: 0 1px 5px rgba(0,0,0,.3);
      cursor: grab;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 11px;
      color: var(--secondary-text-color);
      text-align: center;
      padding: 2px;
      box-sizing: border-box;
      touch-action: none;
    }
    .wall-tile.dragging { opacity: .5; z-index: 10; cursor: grabbing; }
    .wall-tile img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .tile-remove-btn {
      position: absolute;
      top: 4px;
      right: 4px;
      width: 18px;
      height: 18px;
      border-radius: 50%;
      background: rgba(0, 0, 0, 0.6);
      color: #fff;
      border: none;
      font-size: 10px;
      font-weight: bold;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 10;
      opacity: 0;
      transition: opacity 0.15s ease, background 0.15s ease;
      padding: 0;
      line-height: 1;
    }
    .wall-tile:hover .tile-remove-btn {
      opacity: 1;
    }
    .tile-remove-btn:hover {
      background: rgba(239, 68, 68, 0.9);
    }
    .wall-palette-thumb {
      width: 28px;
      height: 28px;
      border-radius: 4px;
      overflow: hidden;
      background: var(--secondary-background-color, #ccc);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 14px;
      flex-shrink: 0;
    }
    .wall-palette-thumb img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .wall-drag-ghost {
      position: fixed;
      pointer-events: none;
      z-index: 1200;
      opacity: .85;
      border-radius: 4px;
      background: var(--card-background-color, #fff);
      box-shadow: 0 4px 16px rgba(0,0,0,.35);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 11px;
      color: var(--primary-text-color);
      text-align: center;
      padding: 2px;
      box-sizing: border-box;
    }

    /* ---- wall image picker: draggable floating panel, not a centered
       modal-overlay -- see the HTML comment above its markup. The overlay
       itself is transparent (the wall stays visible through it) but DOES
       catch pointer events -- clicking it (not the box) closes the picker,
       same "click outside to dismiss" behavior a normal modal backdrop
       gives you, just without darkening the view. ---- */
    .wall-picker-overlay {
      position: fixed;
      inset: 0;
      z-index: 1100;
      display: none;
      background: transparent;
    }
    .wall-picker-box {
      position: absolute;
      left: 50%;
      top: 72px;
      transform: translateX(-50%);
      pointer-events: auto;
      width: 380px;
      max-width: calc(100vw - 32px);
      max-height: calc(100vh - 96px);
      background: var(--card-background-color, #fff);
      border-radius: var(--ha-card-border-radius, 12px);
      box-shadow: 0 10px 40px rgba(0,0,0,.35);
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }
    .wall-picker-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 10px 10px 10px 16px;
      border-bottom: 1px solid var(--divider-color, rgba(0,0,0,.12));
      cursor: grab;
      touch-action: none;
      flex: 0 0 auto;
    }
    .wall-picker-header.dragging { cursor: grabbing; }
    .wall-picker-header h3 { margin: 0; font-size: 15px; color: var(--primary-text-color); flex: 1 1 auto; }
    .wall-picker-body {
      padding: 16px;
      overflow-y: auto;
      flex: 1 1 auto;
    }
    .wall-lock-hint {
      font-size: 12px;
      color: var(--secondary-text-color);
      background: var(--secondary-background-color, #f1f5f9);
      border-radius: 6px;
      padding: 8px 10px;
      margin-top: 10px;
      line-height: 1.5;
    }
    .wall-lock-hint.warn {
      color: var(--warning-color, #b45309);
      background: rgba(180, 83, 9, .1);
    }
    .orientation-toggle {
      display: flex;
      gap: 4px;
      flex: 0 0 auto;
    }
    .orientation-icon-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 26px;
      height: 26px;
      padding: 0;
      border: none;
      border-radius: 6px;
      background: var(--secondary-background-color, #f1f5f9);
      color: var(--secondary-text-color);
      cursor: pointer;
    }
    .orientation-icon-btn.active {
      background: var(--primary-color, #3b82f6);
      color: #fff;
    }
    .frame-ui-link-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 26px;
      height: 26px;
      padding: 0;
      border: none;
      border-radius: 6px;
      background: var(--secondary-background-color, #f1f5f9);
      color: var(--secondary-text-color);
      cursor: pointer;
      text-decoration: none;
    }
    .frame-ui-link-btn:hover {
      background: var(--primary-color, #3b82f6);
      color: #fff;
    }

    /* ---- scene packs ---- */
    .pack-cover {
      width: 100%;
      aspect-ratio: 4 / 3;
      object-fit: cover;
      border-radius: 8px;
      margin-bottom: 10px;
      background: var(--secondary-background-color, #e2e8f0);
      cursor: pointer;
    }
    .pack-desc {
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
      font-size: 12px;
      color: var(--secondary-text-color);
      margin-top: 3px;
    }
    .badge-installed {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 5px 10px;
      border-radius: 999px;
      background: rgba(22,163,74,.12);
      color: var(--success-color, #16a34a);
      font-size: 12px;
      font-weight: 600;
      white-space: nowrap;
    }

    /* ---- scene pack categories ---- */
    .addons-section-title {
      font-size: 18px;
      font-weight: 600;
      color: var(--primary-text-color);
      margin: 0 0 16px;
      border-bottom: 2px solid var(--primary-color, #03a9f4);
      padding-bottom: 8px;
      display: inline-block;
    }
    .addons-crumb {
      display: none;
      align-items: center;
      gap: 10px;
      margin-bottom: 14px;
    }
    .addons-crumb-label {
      font-size: 14px;
      font-weight: 600;
      color: var(--primary-text-color);
    }
    .category-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
      gap: 20px;
    }
    .category-tile {
      position: relative;
      padding: 0;
      overflow: hidden;
      cursor: pointer;
      aspect-ratio: 16 / 10;
      transition: transform .15s ease, box-shadow .15s ease;
    }
    .category-tile:hover {
      transform: translateY(-2px);
      box-shadow: 0 6px 20px rgba(0,0,0,.18);
    }
    .category-tile-cover {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .category-tile-overlay {
      position: absolute;
      inset: auto 0 0 0;
      padding: 16px;
      background: linear-gradient(transparent, rgba(0,0,0,.75));
      color: #fff;
    }
    .category-tile-title {
      font-size: 18px;
      font-weight: 700;
    }
    .category-tile-summary {
      font-size: 12px;
      opacity: .9;
      margin-top: 2px;
    }

    /* ---- addons hub grid and tiles ---- */
    .addons-hub-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
      gap: 20px;
      margin-top: 16px;
    }
    .addons-hub-tile {
      display: flex;
      align-items: center;
      gap: 16px;
      padding: 20px;
      cursor: pointer;
      transition: transform .15s ease, box-shadow .15s ease;
      border: 1px solid var(--divider-color, rgba(0,0,0,.12));
    }
    .addons-hub-tile:hover {
      transform: translateY(-2px);
      box-shadow: 0 6px 20px rgba(0,0,0,.18);
    }
    .addons-hub-tile-icon {
      font-size: 36px;
      flex-shrink: 0;
    }
    .addons-hub-tile-content {
      flex: 1;
      min-width: 0;
    }
    .addons-hub-tile-title {
      font-size: 18px;
      font-weight: 600;
      color: var(--primary-text-color);
      margin-bottom: 4px;
    }
    .addons-hub-tile-desc {
      font-size: 13px;
      color: var(--secondary-text-color);
      line-height: 1.4;
    }

    /* ---- xOTD "Daily Content" tab: one tile per content type ---- */
    .xotd-mode-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
      gap: 14px;
    }
    .xotd-mode-tile {
      cursor: pointer;
      text-align: center;
      padding: 20px 14px;
      transition: transform .15s ease, box-shadow .15s ease;
    }
    .xotd-mode-tile:hover {
      transform: translateY(-2px);
      box-shadow: 0 6px 20px rgba(0,0,0,.18);
    }
    .xotd-mode-tile-icon {
      font-size: 30px;
      margin-bottom: 8px;
    }
    .xotd-mode-tile-title {
      font-size: 13.5px;
      font-weight: 600;
    }
    .xotd-mode-tile-desc {
      font-size: 11.5px;
      color: var(--secondary-text-color);
      margin-top: 4px;
      line-height: 1.4;
    }

    /* ---- scene pack preview (read-only image gallery) ---- */
    .pack-preview-nav {
      position: absolute;
      top: 50%;
      transform: translateY(-50%);
      width: 44px;
      height: 44px;
      border-radius: 50%;
      border: none;
      background: rgba(255,255,255,.12);
      color: #fff;
      font-size: 24px;
      cursor: pointer;
      z-index: 1;
    }
    .pack-preview-nav:hover { background: rgba(255,255,255,.22); }
    .pack-preview-prev { left: 8px; }
    .pack-preview-next { right: 8px; }
    .pack-preview-counter {
      margin-left: auto;
      font-size: 13px;
      opacity: .75;
      flex: 0 0 auto;
    }
    .pack-preview-caption {
      padding: 10px 18px 18px;
      font-size: 13px;
      color: rgba(255,255,255,.85);
      text-align: center;
      flex: 0 0 auto;
    }
    .scene-mapping-row {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 6px 0;
    }
    .scene-mapping-thumb {
      width: 40px;
      height: 40px;
      border-radius: 6px;
      overflow: hidden;
      background: var(--secondary-background-color, #f1f5f9);
      display: flex;
      align-items: center;
      justify-content: center;
      flex: 0 0 auto;
      font-size: 16px;
    }
    .scene-mapping-thumb img { width: 100%; height: 100%; object-fit: cover; }
    .scene-mapping-frame {
      flex: 1;
      min-width: 0;
      font-size: 13px;
      color: var(--primary-text-color);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .scene-mapping-row select { flex: 1.4; min-width: 0; }

    /* -- crop editor (aspect follows the selected frame's orientation) ---- */
    .editor-overlay {
      position: fixed;
      inset: 0;
      background: rgba(15, 23, 42, .85);
      z-index: 1000;
      display: none;
      flex-direction: column;
      color: #fff;
    }
    .editor-header {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 14px 18px;
      flex: 0 0 auto;
    }
    .editor-back {
      flex: 0 0 auto;
      width: 36px;
      height: 36px;
      border-radius: 50%;
      background: rgba(255,255,255,.12);
      color: #fff;
      border: none;
      font-size: 18px;
      cursor: pointer;
    }
    .editor-title {
      font-size: 14px;
      font-weight: 500;
      opacity: .9;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .editor-stage {
      flex: 1 1 auto;
      position: relative;
      margin: 0 18px;
      min-height: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
    }
    .editor-stage img {
      max-width: 100%;
      max-height: 100%;
      display: block;
      user-select: none;
      -webkit-user-drag: none;
    }
    .crop-box {
      position: absolute;
      border: 2px solid #f97316;
      box-shadow: 0 0 0 4000px rgba(0,0,0,.45);
      touch-action: none;
      cursor: move;
    }
    .crop-handle {
      position: absolute;
      width: 16px;
      height: 16px;
      background: #f97316;
      border: 2px solid #fff;
      border-radius: 50%;
      touch-action: none;
    }
    .editor-hint {
      font-size: 12px;
      opacity: .65;
      line-height: 1.4;
    }
    .crop-handle.tl { left: -9px; top: -9px; cursor: nwse-resize; }
    .crop-handle.tr { right: -9px; top: -9px; cursor: nesw-resize; }
    .crop-handle.bl { left: -9px; bottom: -9px; cursor: nesw-resize; }
    .crop-handle.br { right: -9px; bottom: -9px; cursor: nwse-resize; }
    .editor-controls {
      flex: 0 0 auto;
      padding: 16px 18px 22px;
      max-width: 420px;
      margin: 0 auto;
      width: 100%;
      box-sizing: border-box;
    }
    .editor-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 12px;
      gap: 12px;
    }
    .editor-label {
      font-size: 13px;
      opacity: .8;
      flex: 0 0 auto;
    }
    .pill-group { display: flex; gap: 8px; }
    .pill {
      padding: 7px 16px;
      border-radius: 999px;
      border: 1px solid rgba(255,255,255,.3);
      background: transparent;
      color: #fff;
      font-size: 13px;
      cursor: pointer;
      flex: 0 0 auto;
    }
    .pill.active {
      background: #f97316;
      border-color: #f97316;
      font-weight: 600;
    }
    #editor-frame-row select {
      flex: 1;
      padding: 7px 10px;
      border-radius: 6px;
      border: 1px solid rgba(255,255,255,.3);
      background: rgba(255,255,255,.08);
      color: #fff;
      font-size: 13px;
    }
    .editor-actions {
      display: flex;
      flex-direction: column;
      gap: 10px;
      margin-top: 6px;
    }
    .editor-actions button {
      width: 100%;
      padding: 12px;
      border-radius: 10px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      border: 1px solid rgba(255,255,255,.25);
      background: transparent;
      color: #fff;
    }
    .editor-actions .btn-primary { background: #f97316; border-color: #f97316; color: #fff; }
    .editor-actions .editor-danger { color: #f87171; border-color: rgba(248,113,113,.4); }
    #editor-fb { margin-top: 10px; }

    /* Embedded config/options flow modal */
    .flow-desc {
      font-size: 13px;
      color: var(--secondary-text-color);
      margin: 0 0 14px;
      white-space: pre-line;
    }
    .flow-field-error {
      color: var(--error-color, #db4437);
      font-size: 12px;
      margin-top: 4px;
    }
    .flow-loading {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 18px 4px;
      color: var(--secondary-text-color);
      font-size: 14px;
    }
    .flow-loading::before {
      content: '';
      width: 18px;
      height: 18px;
      border: 2px solid var(--divider-color, #444);
      border-top-color: var(--primary-color, #03a9f4);
      border-radius: 50%;
      animation: flow-spin .8s linear infinite;
      flex: 0 0 auto;
    }
    @keyframes flow-spin { to { transform: rotate(360deg); } }

    /* First-run onboarding wizard: white card on a dark navy gradient
       (matches the design mockup). Deliberately theme-independent -- the
       fixed light palette below is the design, so reused pieces rendered
       inside it (.backend-form, .muted, .feedback) get scoped overrides
       instead of the HA theme variables they normally inherit. */
    .ob-overlay {
      position: absolute;
      inset: 0;
      display: none;
      align-items: center;
      justify-content: center;
      z-index: 1000;
      overflow-y: auto;
      padding: 32px;
      background: linear-gradient(150deg, #0c1829 0%, #0f2a45 60%, #0c1829 100%);
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif;
    }
    .ob-card {
      background: #fff;
      border-radius: 24px;
      width: 100%;
      max-width: 600px;
      overflow: hidden;
      box-shadow: 0 32px 96px rgba(0,0,0,.55);
      animation: ob-slide-up .3s ease;
      color: #111827;
      margin: auto;
    }
    .ob-progress { height: 3px; background: #f0f2f5; }
    .ob-progress > div {
      height: 100%;
      background: linear-gradient(90deg, #03a9f4, #38bdf8);
      transition: width .4s ease;
    }
    .ob-header {
      padding: 16px 28px 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      min-height: 27px;
    }
    .ob-dots { display: flex; gap: 5px; align-items: center; }
    .ob-dot { width: 7px; height: 7px; border-radius: 50%; background: #e5e7eb; transition: background .3s; }
    .ob-dot.active { background: #03a9f4; }
    .ob-skip {
      border: none;
      background: transparent;
      font-size: 12px;
      color: #9ca3af;
      cursor: pointer;
      font-family: inherit;
      padding: 4px 8px;
      border-radius: 6px;
    }
    .ob-skip:hover { color: #6b7280; }
    .ob-step { padding: 20px 28px 32px; }
    .ob-step.centered { padding: 36px 40px 40px; text-align: center; }
    .ob-illus { background: #f3f6f9; border-radius: 16px; padding: 16px; margin-bottom: 24px; }
    .ob-eyebrow {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: .09em;
      text-transform: uppercase;
      color: #03a9f4;
      margin-bottom: 8px;
    }
    .ob-h1 { font-size: 21px; font-weight: 800; color: #111827; letter-spacing: -.02em; margin-bottom: 10px; }
    .ob-copy { font-size: 14px; color: #6b7280; line-height: 1.75; margin-bottom: 10px; }
    .ob-copy strong { color: #374151; }
    .ob-tip {
      font-size: 13px;
      color: #6b7280;
      line-height: 1.6;
      margin-bottom: 20px;
      padding: 10px 14px;
      background: #f8fafc;
      border-radius: 9px;
      border-left: 3px solid #03a9f4;
    }
    .ob-cta {
      width: 100%;
      padding: 13px;
      background: #03a9f4;
      color: #fff;
      border: none;
      border-radius: 12px;
      font-size: 14px;
      font-weight: 700;
      cursor: pointer;
      font-family: inherit;
    }
    .ob-cta.big { padding: 15px; border-radius: 13px; font-size: 15px; }
    .ob-ghost {
      width: 100%;
      padding: 11px;
      background: transparent;
      color: #9ca3af;
      border: none;
      border-radius: 13px;
      font-size: 13px;
      cursor: pointer;
      font-family: inherit;
      margin-top: 6px;
    }
    .ob-ghost:hover { color: #6b7280; }
    .ob-actions { margin-bottom: 20px; }
    .ob-actions .banner-add-btn { margin: 0 6px 6px 0; }
    .ob-storage-rows { display: flex; flex-direction: column; gap: 8px; margin-bottom: 14px; }
    .ob-storage-row {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 12px 16px;
      border: 2px solid #e5e7eb;
      border-radius: 12px;
      cursor: pointer;
      background: #fff;
      transition: border-color .15s, background .15s;
    }
    .ob-storage-row.selected { border-color: #03a9f4; background: rgba(3,169,244,.04); }
    .ob-radio {
      width: 18px;
      height: 18px;
      border-radius: 50%;
      border: 2px solid #d1d5db;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .ob-storage-row.selected .ob-radio { border-color: #03a9f4; }
    .ob-radio-fill { width: 9px; height: 9px; border-radius: 50%; background: #03a9f4; }
    .ob-storage-name { font-size: 13px; font-weight: 600; color: #111827; }
    .ob-storage-desc { font-size: 11px; color: #6b7280; margin-top: 1px; }
    .ob-badge {
      font-size: 10px;
      font-weight: 700;
      color: #03a9f4;
      background: rgba(3,169,244,.1);
      padding: 3px 9px;
      border-radius: 999px;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .ob-cheat { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 28px; text-align: left; }
    .ob-cheat > div { background: #f8fafc; border-radius: 12px; padding: 14px; }
    .ob-overlay .muted { color: #6b7280; }
    .ob-overlay .muted code { background: #f1f5f9; color: #111827; }
    .ob-overlay .backend-form input[type="text"], .ob-overlay .backend-form input[type="password"] {
      border: 1px solid #d1d5db;
      background: #fff;
      color: #111827;
    }
    @keyframes ob-slide-up { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
    @keyframes ob-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .35; } }
    .discovery-banner {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
      margin: 0 0 14px;
      padding: 12px 16px;
      border-radius: var(--ha-card-border-radius, 12px);
      background: color-mix(in srgb, var(--primary-color, #03a9f4) 12%, transparent);
      border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 35%, transparent);
      font-size: 14px;
    }
    .update-banner {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
      margin: 0 0 14px;
      padding: 12px 16px;
      border-radius: var(--ha-card-border-radius, 12px);
      background: color-mix(in srgb, var(--accent-color, #ff9800) 14%, transparent);
      border: 1px solid color-mix(in srgb, var(--accent-color, #ff9800) 40%, transparent);
      font-size: 14px;
    }
    .update-banner .update-banner-text {
      flex: 1 1 auto;
      min-width: 12em;
      line-height: 1.4;
    }
    .update-banner .banner-add-btn,
    .update-banner .banner-dismiss-btn {
      padding: 6px 14px;
      border-radius: 8px;
      border: none;
      font-weight: 600;
      cursor: pointer;
      flex: 0 0 auto;
    }
    .update-banner .banner-add-btn {
      background: var(--primary-color, #03a9f4);
      color: var(--text-primary-color, #fff);
    }
    .update-banner .banner-dismiss-btn {
      background: transparent;
      color: var(--primary-text-color);
      border: 1px solid color-mix(in srgb, var(--primary-text-color, #111) 22%, transparent);
    }
    .wall-drag-ghost.colliding {
      outline: 2px solid #ef4444;
      background: rgba(239, 68, 68, .25) !important;
    }
    .wall-drag-ghost.off-canvas {
      opacity: .4;
      outline: 2px dashed #ef4444;
    }

    /* ---- Photo Library shelf: the bookshelf under the gallery wall ---- */
    .library-shelf {
      position: relative;   /* the desk calendar is absolutely placed on the shelf */
      display: block;
      width: 100%;
      margin: 22px 0 4px;
    }
    .library-shelf .shelf-main {
      display: block;
      width: 100%;
      padding: 0;
      border: none;
      background: none;
      cursor: pointer;
      font: inherit;
      color: inherit;
    }
    .library-shelf .shelf-main:focus-visible {
      outline: 3px solid var(--primary-color, #03a9f4);
      outline-offset: 4px;
      border-radius: 6px;
    }
    /* The desk calendar standing on the shelf among the books: white leaf,
       red header band, today's date. bottom is anchored to the shelf board
       (books row is 62px tall, so the board's top edge is 62px from the
       shelf's top). */
    .library-shelf .shelf-calendar {
      position: absolute;
      top: 62px;
      right: 44px;
      transform: translateY(-100%) rotate(3deg);
      display: flex;
      flex-direction: column;
      align-items: stretch;
      width: 38px;
      height: 44px;
      padding: 0;
      border: 2px solid #3f3a35;
      border-radius: 3px;
      background: #fdfaf3;
      cursor: pointer;
      font: inherit;
      overflow: hidden;
      box-shadow: 2px 2px 5px rgba(0, 0, 0, .25);
      transition: transform .15s ease;
    }
    .library-shelf .shelf-calendar:hover,
    .library-shelf .shelf-calendar:focus-visible {
      transform: translateY(-100%) rotate(0deg) scale(1.12);
    }
    .library-shelf .shelf-calendar:focus-visible {
      outline: 3px solid var(--primary-color, #03a9f4);
      outline-offset: 2px;
    }
    .shelf-calendar .shelf-calendar-month {
      background: #c0392b;
      color: #fff;
      font-size: 9px;
      font-weight: 700;
      letter-spacing: .05em;
      line-height: 14px;
      text-transform: uppercase;
    }
    .shelf-calendar .shelf-calendar-day {
      flex: 1;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 17px;
      font-weight: 700;
      color: #2c2c2c;
    }
    @media (prefers-reduced-motion: reduce) {
      .library-shelf .shelf-calendar { transition: none; }
      .library-shelf .shelf-calendar:hover { transform: translateY(-100%) rotate(3deg); }
    }
    .library-shelf .shelf-books {
      display: flex;
      align-items: flex-end;
      gap: 3px;
      height: 62px;
      padding: 0 26px;
    }
    .library-shelf .book {
      width: 14px;
      height: 50px;
      border-radius: 2px 2px 0 0;
      box-shadow: inset -3px 0 rgba(0, 0, 0, .22), inset 0 6px rgba(255, 255, 255, .08);
      transition: transform .15s ease;
    }
    /* Varied spines: heights/widths first, then a muted gallery palette --
       ochre, indigo, moss, brick, mustard, slate -- cycling out of phase
       with the size rules so no two neighbors match. */
    .library-shelf .book:nth-child(3n)   { height: 57px; width: 11px; }
    .library-shelf .book:nth-child(4n)   { height: 44px; width: 18px; }
    .library-shelf .book:nth-child(5n+2) { height: 60px; }
    .library-shelf .book:nth-child(6n+1) { background: #b08968; }
    .library-shelf .book:nth-child(6n+2) { background: #4a5d8a; }
    .library-shelf .book:nth-child(6n+3) { background: #6b7f5e; }
    .library-shelf .book:nth-child(6n+4) { background: #9d5b4d; }
    .library-shelf .book:nth-child(6n+5) { background: #c4a24e; }
    .library-shelf .book:nth-child(6n)   { background: #6e6a8f; }
    .library-shelf .book.leaning {
      transform: rotate(8deg);
      transform-origin: bottom right;
      margin-right: 10px;
    }
    /* Two books lying flat -- every real shelf has them. */
    .library-shelf .book-stack {
      display: flex;
      flex-direction: column;
      justify-content: flex-end;
      gap: 2px;
      margin: 0 2px;
    }
    .library-shelf .book-stack i {
      display: block;
      width: 44px;
      height: 11px;
      border-radius: 2px;
      background: #8a7a5c;
      box-shadow: inset 0 -3px rgba(0, 0, 0, .2);
    }
    .library-shelf .book-stack i:last-child { width: 50px; background: #74576a; }
    /* A little framed photo leaning against the books -- this is a PHOTO
       library, not a bookstore. */
    .library-shelf .shelf-photo {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 34px;
      height: 40px;
      margin: 0 4px;
      font-size: 17px;
      background: #fdfaf3;
      border: 3px solid #3f3a35;
      border-radius: 2px;
      transform: rotate(-4deg);
      box-shadow: 2px 2px 5px rgba(0, 0, 0, .25);
    }
    .library-shelf .shelf-board {
      height: 13px;
      border-radius: 3px;
      background: linear-gradient(#96683c, #6d451f);
      box-shadow: 0 4px 8px rgba(0, 0, 0, .28);
    }
    .library-shelf .shelf-label {
      display: flex;
      align-items: baseline;
      gap: 10px;
      justify-content: center;
      margin-top: 8px;
      flex-wrap: wrap;
    }
    .library-shelf .shelf-label strong {
      font-size: 14px;
      color: var(--primary-text-color);
    }
    .library-shelf .shelf-label span {
      font-size: 12px;
      color: var(--secondary-text-color);
    }
    .library-shelf .shelf-main:hover .book:nth-child(odd)  { transform: translateY(-3px); }
    .library-shelf .shelf-main:hover .book.leaning          { transform: rotate(8deg) translateY(-2px); }
    .library-shelf .shelf-main:hover .shelf-label strong    { color: var(--primary-color, #03a9f4); }
    @media (prefers-reduced-motion: reduce) {
      .library-shelf .book { transition: none; }
      .library-shelf .shelf-main:hover .book:nth-child(odd),
      .library-shelf .shelf-main:hover .book.leaning { transform: none; }
    }

    /* ---- Scheduled events: the shared dialog + the calendar popup ---- */
    .seg-control {
      display: inline-flex;
      border: 1px solid var(--divider-color, #444);
      border-radius: 8px;
      overflow: hidden;
    }
    .seg-control button {
      padding: 7px 14px;
      border: none;
      background: none;
      color: var(--primary-text-color);
      font: inherit;
      font-size: 13px;
      cursor: pointer;
    }
    .seg-control button + button {
      border-left: 1px solid var(--divider-color, #444);
    }
    .seg-control button.active {
      background: var(--primary-color, #03a9f4);
      color: #fff;
    }
    .schedule-in-row { display: flex; gap: 8px; }
    .schedule-in-row input { width: 90px; }
    .weekday-toggle { display: flex; gap: 4px; flex-wrap: wrap; }
    .weekday-toggle button {
      width: 38px;
      padding: 7px 0;
      border: 1px solid var(--divider-color, #444);
      border-radius: 8px;
      background: none;
      color: var(--primary-text-color);
      font: inherit;
      font-size: 12px;
      cursor: pointer;
    }
    .weekday-toggle button.active {
      background: var(--primary-color, #03a9f4);
      border-color: var(--primary-color, #03a9f4);
      color: #fff;
    }
    .schedule-slideshow-hint {
      margin: 4px 0 0;
      padding: 8px 10px;
      border-radius: 8px;
      background: var(--secondary-background-color, rgba(127,127,127,.12));
      font-size: 12px;
      color: var(--secondary-text-color);
    }
    .schedule-action-summary {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 13px;
    }
    .schedule-action-summary .schedule-thumb,
    .cal-event .schedule-thumb {
      width: 34px;
      height: 34px;
      flex: 0 0 auto;
      border-radius: 4px;
      overflow: hidden;
      background: var(--secondary-background-color, rgba(127,127,127,.15));
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .schedule-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .cal-nav {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      margin: 6px 0 10px;
    }
    .cal-nav .cal-title { font-size: 15px; font-weight: 600; min-width: 150px; text-align: center; }
    .cal-grid {
      display: grid;
      grid-template-columns: repeat(7, 1fr);
      gap: 3px;
    }
    .cal-grid .cal-dow {
      text-align: center;
      font-size: 11px;
      color: var(--secondary-text-color);
      padding: 2px 0 6px;
    }
    .cal-grid .cal-day {
      min-height: 58px;
      padding: 4px;
      border: 1px solid var(--divider-color, #333);
      border-radius: 6px;
      background: none;
      color: var(--primary-text-color);
      font: inherit;
      text-align: left;
      vertical-align: top;
      cursor: pointer;
      overflow: hidden;
    }
    .cal-grid .cal-day.other-month { opacity: .35; }
    .cal-grid .cal-day.today .cal-day-num {
      background: var(--primary-color, #03a9f4);
      color: #fff;
      border-radius: 50%;
    }
    .cal-grid .cal-day.selected { outline: 2px solid var(--primary-color, #03a9f4); }
    .cal-day .cal-day-num {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 20px;
      height: 20px;
      font-size: 12px;
    }
    .cal-day .cal-chip {
      display: block;
      margin-top: 2px;
      padding: 1px 5px;
      border-radius: 4px;
      background: var(--primary-color, #03a9f4);
      color: #fff;
      font-size: 10px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .cal-day .cal-chip.muted { background: var(--secondary-background-color, #555); color: var(--secondary-text-color); }
    .cal-day .cal-chip.broken { background: var(--error-color, #b3261e); }
    .cal-day-list { margin-top: 14px; }
    .cal-event {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 8px 10px;
      border: 1px solid var(--divider-color, #333);
      border-radius: 8px;
      margin-bottom: 6px;
    }
    .cal-event.muted { opacity: .55; }
    .cal-event .cal-event-main { flex: 1 1 auto; min-width: 0; }
    .cal-event .cal-event-name { font-size: 13px; font-weight: 600; }
    .cal-event .cal-event-detail { font-size: 12px; color: var(--secondary-text-color); }
    .cal-event .cal-event-note { font-size: 11px; color: var(--warning-color, #c4a24e); }
    .cal-event .cal-event-actions { display: flex; align-items: center; gap: 4px; flex: 0 0 auto; }
    .cal-event .cal-event-actions button {
      padding: 4px 8px;
      border: none;
      border-radius: 6px;
      background: none;
      color: var(--primary-text-color);
      font: inherit;
      font-size: 13px;
      cursor: pointer;
    }
    .cal-event .cal-event-actions button:hover { background: var(--secondary-background-color, rgba(127,127,127,.15)); }
    .wall-tile.selected {
      outline: 3px solid var(--primary-color, #03a9f4);
      outline-offset: 2px;
    }
    /* Wallpaper mode (Walls tab): #wall-canvas wears this skin in place --
       frames become transparent windows over a shared, independently
       positioned/scaled background image instead of thumbnail tiles, so
       the base .wall-tile look is stripped down to a border. Unlike an
       earlier version of this feature, the background's rect is never
       derived from the frames' bounding box -- it's its own object on the
       canvas (see _wallWallpaperEdit) so dragging a frame can never
       resize, reposition, or distort it. */
    .wall-canvas.wallpaper-mode {
      background-image: none;
      background-color: #0b1120;
    }
    .wall-wallpaper-bg {
      position: absolute;
      overflow: hidden;
      background: repeating-conic-gradient(#1e293b 0% 25%, #0f172a 0% 50%) 50% / 24px 24px;
      cursor: grab;
      touch-action: none;
    }
    .wall-wallpaper-bg img {
      width: 100%;
      height: 100%;
      object-fit: fill;
      display: block;
      pointer-events: none;
    }
    .wall-frame-thumb img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .wall-wallpaper-resize-handle {
      position: absolute;
      right: -7px;
      bottom: -7px;
      width: 14px;
      height: 14px;
      border-radius: 50%;
      background: var(--primary-color, #03a9f4);
      border: 2px solid #fff;
      box-shadow: 0 1px 4px rgba(0,0,0,.5);
      cursor: nwse-resize;
      touch-action: none;
    }
    .wall-wallpaper-empty-hint {
      position: absolute;
      inset: 12px;
      display: flex;
      align-items: center;
      justify-content: center;
      color: var(--secondary-text-color, #94a3b8);
      font-size: 13px;
      text-align: center;
      border: 2px dashed var(--divider-color, rgba(255,255,255,.2));
      border-radius: 8px;
      padding: 8px;
      box-sizing: border-box;
    }
    .wall-wallpaper-tile {
      background: transparent !important;
      box-shadow: none !important;
      border: 2px dashed rgba(59, 130, 246, 0.9);
    }
    .wall-wallpaper-tile.selected {
      border-style: solid;
    }
    .wall-wallpaper-tile-label {
      position: absolute;
      top: 2px;
      left: 2px;
      font-size: 10px;
      font-weight: 700;
      color: #fff;
      background: rgba(15, 23, 42, 0.85);
      padding: 2px 6px;
      border-radius: 4px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: calc(100% - 8px);
      box-sizing: border-box;
      pointer-events: none;
    }
    /* Rubber-band multi-select rectangle, drawn while dragging on empty
       canvas. pointer-events:none so it never eats its own pointerup. */
    .wall-marquee {
      position: absolute;
      border: 1px dashed var(--primary-color, #03a9f4);
      background: rgba(3, 169, 244, .10);
      border-radius: 2px;
      pointer-events: none;
      z-index: 5;
    }
    .wall-align-toolbar {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      margin: 0 0 8px;
    }
    .wall-align-toolbar .wall-align-count {
      font-size: 12px;
      color: var(--secondary-text-color);
      margin-right: 4px;
    }
    .wall-align-toolbar .wall-align-sep {
      width: 1px;
      height: 18px;
      background: var(--divider-color, #444);
      margin: 0 4px;
    }
    .wall-align-toolbar button {
      padding: 5px 10px;
      border: 1px solid var(--divider-color, #444);
      border-radius: 8px;
      background: none;
      color: var(--primary-text-color);
      font: inherit;
      font-size: 12px;
      cursor: pointer;
    }
    .wall-align-toolbar button:hover {
      border-color: var(--primary-color, #03a9f4);
      color: var(--primary-color, #03a9f4);
    }
    .wall-tile-media {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      font-size: 11px;
      text-align: center;
      padding: 2px;
      box-sizing: border-box;
    }
    .wall-tile-media img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .wall-tile-footer {
      position: absolute;
      left: 0;
      right: 0;
      bottom: 0;
      display: flex;
      align-items: center;
      gap: 3px;
      padding: 2px 4px;
      font-size: 10px;
      line-height: 1.3;
      background: rgba(15, 23, 42, .68);
      color: #fff;
      z-index: 2;
      pointer-events: none;
    }
    .wall-tile-footer .wall-tile-name {
      flex: 1 1 auto;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .wall-tile-footer .wall-tile-status { flex: 0 0 auto; white-space: nowrap; }
    .wall-tile-footer .wall-tile-gear {
      background: none;
      border: none;
      color: #fff;
      cursor: pointer;
      padding: 0 2px;
      font-size: 12px;
      flex: 0 0 auto;
      pointer-events: auto;
    }
    /* Send-model state: staged this session / mapped by the selected
       scene / merely showing the frame's current content. */
    .wall-tile-badge {
      position: absolute;
      top: 2px;
      left: 2px;
      z-index: 2;
      font-size: 9px;
      font-weight: 700;
      letter-spacing: .4px;
      text-transform: uppercase;
      padding: 1px 6px;
      border-radius: 8px;
      color: #fff;
      pointer-events: none;
    }
    .wall-tile-badge[data-kind="staged"]  { background: var(--primary-color, #03a9f4); }
    .wall-tile-badge[data-kind="scene"]   { background: #8b5cf6; }
    .wall-tile-badge[data-kind="onframe"] { background: rgba(100, 116, 139, .9); }
    .wall-tile-badge[data-kind="ondeck"]  { background: #ea580c; }
    .wall-tile-badge[data-kind="skill"]   { background: #d97706; }
    .wall-tile-skill {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      height: 100%;
      gap: 6px;
      text-align: center;
      padding: 0 6px;
      box-sizing: border-box;
      background: var(--card-background-color, #1e1e1e);
    }
    .wall-tile-skill .wall-tile-skill-icon { font-size: 28px; line-height: 1; }
    .wall-tile-skill .wall-tile-skill-label {
      font-size: 12px;
      color: var(--primary-text-color);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      max-width: 100%;
    }
    @keyframes frame-sway {
      0%   { transform: rotate(var(--base-rot,0deg)) translateY(0); }
      25%  { transform: rotate(calc(var(--base-rot,0deg) - 1.5deg)) translateY(-2px); }
      50%  { transform: rotate(calc(var(--base-rot,0deg) + 1.5deg)) translateY(-1px); }
      75%  { transform: rotate(calc(var(--base-rot,0deg) - 0.8deg)) translateY(-2px); }
      100% { transform: rotate(var(--base-rot,0deg)) translateY(0); }
    }
    .wall-pick-tile {
      display:flex;flex-direction:column;align-items:center;gap:6px;
      padding:8px 10px 10px;border-radius:10px;
      border:1.5px solid var(--divider-color,#e2e8f0);
      background:var(--secondary-background-color,#f8fafc);
      cursor:pointer;flex-shrink:0;min-width:90px;
      transition:border-color .15s,background .15s,box-shadow .15s;
    }
    .wall-pick-tile:hover { border-color:var(--primary-color,#03a9f4); background:var(--primary-background-color,#f0f9ff); box-shadow:0 2px 8px rgba(3,169,244,.15); }
    .wall-pick-tile.active { border-color:var(--primary-color,#03a9f4); background:rgba(3,169,244,.08); box-shadow:0 2px 8px rgba(3,169,244,.18); }
    .wall-pick-mini { width:80px;height:56px;border-radius:5px;position:relative;overflow:visible;flex-shrink:0;background-image:linear-gradient(180deg,#ede8db 0%,#f0ebe0 60%,#e8e2d4 100%);box-shadow:inset 0 1px 0 rgba(255,255,255,.6),inset 0 -1px 0 rgba(0,0,0,.06); }
    .wall-pick-mini::after { content:'';position:absolute;bottom:0;left:0;right:0;height:5px;border-radius:0 0 5px 5px;background:#cfc8b8; }
    .wall-pick-frame { position:absolute;border-radius:1px;box-shadow:0 0 0 1.5px #8a7a5a,0 0 0 2.5px #c4b48e,0 1px 3px rgba(0,0,0,.3);overflow:hidden;transform-origin:50% -12px;transform:rotate(var(--base-rot,0deg));transition:transform .2s ease; }
    .wall-pick-frame::before { content:'';position:absolute;top:-4px;left:50%;transform:translateX(-50%);width:3px;height:3px;border-radius:50%;background:#8a7a5a;z-index:2; }
    .wall-pick-tile:hover .wall-pick-frame { animation:frame-sway .55s ease-in-out forwards; }
    .wall-pick-tile:hover .wall-pick-frame:nth-child(1) { animation-delay:0s; }
    .wall-pick-tile:hover .wall-pick-frame:nth-child(2) { animation-delay:.07s; }
    .wall-pick-tile:hover .wall-pick-frame:nth-child(3) { animation-delay:.14s; }
    .wall-pick-tile:hover .wall-pick-frame:nth-child(4) { animation-delay:.05s; }
    .wall-pick-name { font-size:12px;font-weight:500;color:var(--primary-text-color);white-space:nowrap; }
    .wall-pick-tile.active .wall-pick-name { font-weight:600;color:var(--primary-color,#03a9f4); }
    .wall-pick-count { font-size:10px;color:var(--secondary-text-color);margin-top:-4px;white-space:nowrap; }
    .discovery-banner .banner-add-btn {
      padding: 6px 14px;
      border-radius: 8px;
      border: none;
      background: var(--primary-color, #03a9f4);
      color: var(--text-primary-color, #fff);
      font-weight: 600;
      cursor: pointer;
      flex: 0 0 auto;
    }
    .modal-row input[type="checkbox"] {
      width: auto;
      transform: scale(1.2);
      margin-right: auto;
    }

    /* ---- Virtual Wall Hover Overlay ---- */
    .wall-tile-hover-overlay {
      position: absolute;
      inset: 0;
      background: rgba(15, 23, 42, 0.75);
      display: grid;
      grid-template: 1fr 1fr / 1fr 1fr;
      opacity: 0;
      transition: opacity 0.2s ease;
      z-index: 5;
      pointer-events: none;
    }
    .wall-tile:hover .wall-tile-hover-overlay {
      opacity: 1;
      pointer-events: auto;
    }
    .wall-tile.dragging .wall-tile-hover-overlay {
      opacity: 0 !important;
      pointer-events: none !important;
    }
    .wall-tile-quadrant {
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      color: rgba(255, 255, 255, 0.7);
      transition: color 0.15s ease, background-color 0.15s ease;
      box-sizing: border-box;
    }
    .wall-tile-quadrant:hover {
      color: #ffffff;
      background-color: rgba(255, 255, 255, 0.1);
    }
    .wall-tile-quadrant svg {
      width: 20px;
      height: 20px;
      transition: transform 0.15s ease;
    }
    .wall-tile-quadrant:hover svg {
      transform: scale(1.15);
    }
    .wall-tile-quadrant[data-action="select-image"] {
      border-right: 1px solid rgba(255, 255, 255, 0.15);
      border-bottom: 1px solid rgba(255, 255, 255, 0.15);
    }
    .wall-tile-quadrant[data-action="remove-tile"] {
      border-bottom: 1px solid rgba(255, 255, 255, 0.15);
    }
    .wall-tile-quadrant[data-action="info"] {
      border-right: 1px solid rgba(255, 255, 255, 0.15);
    }

    /* ---- Advanced Options in Options Flow ---- */
    .options-advanced-toggle {
      color: var(--primary-color, #3b82f6);
      cursor: pointer;
      font-size: 13px;
      font-weight: 500;
      margin: 12px 0 8px 0;
      user-select: none;
      display: inline-block;
    }
    .options-advanced-toggle:hover {
      text-decoration: underline;
    }
    .options-advanced-fields {
      border-top: 1px dashed var(--divider-color, rgba(0,0,0,.15));
      padding-top: 12px;
      margin-top: 8px;
    }
    .options-advanced-actions {
      display: flex;
      gap: 8px;
      margin-top: 16px;
    }
    .btn-danger {
      background: #ef4444 !important;
      color: #ffffff !important;
    }
    .btn-danger:hover {
      background: #dc2626 !important;
    }

    /* ---- Variant A: Mobile App Shell & Frame Card Deck ---- */
    .mobile-app-header {
      display: none;
    }
    .wall-mobile-layout-btn {
      display: none;
    }
    .wall-frame-deck {
      display: none;
    }
    .wall-deck-card {
      background: var(--card-background-color, #fff);
      border: 1px solid var(--divider-color, rgba(0, 0, 0, 0.12));
      border-radius: 14px;
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 12px;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06);
    }
    .wall-deck-card.selected {
      border-color: var(--primary-color, #3b82f6);
      box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.25);
    }
    .wall-deck-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 8px;
    }
    .wall-deck-title {
      font-size: 15px;
      font-weight: 700;
      color: var(--primary-text-color);
    }
    .wall-deck-meta {
      font-size: 12px;
      color: var(--secondary-text-color);
      margin-top: 2px;
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .wall-deck-badge {
      display: inline-flex;
      align-items: center;
      padding: 3px 9px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      flex-shrink: 0;
    }
    .wall-deck-badge[data-kind="onframe"] {
      background: rgba(16, 185, 129, 0.15);
      color: #10b981;
    }
    .wall-deck-badge[data-kind="ondeck"] {
      background: rgba(245, 158, 11, 0.18);
      color: #d97706;
    }
    .wall-deck-badge[data-kind="staged"],
    .wall-deck-badge[data-kind="scene"],
    .wall-deck-badge[data-kind="skill"] {
      background: rgba(59, 130, 246, 0.16);
      color: #3b82f6;
    }
    .wall-deck-body {
      display: flex;
      align-items: center;
      gap: 14px;
    }
    .wall-deck-bezel {
      flex: 0 0 auto;
      background: #f8fafc;
      padding: 6px;
      border-radius: 8px;
      border: 1px solid rgba(148, 163, 184, 0.45);
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.12);
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      position: relative;
    }
    .wall-deck-bezel img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      border-radius: 3px;
      display: block;
    }
    .wall-deck-actions {
      flex: 1 1 auto;
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }
    .wall-deck-actions button {
      min-height: 40px;
      padding: 8px 10px;
      font-size: 13px;
      border-radius: 10px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    /* Enlarge crop-handle touch hit zone to 44x44px (WCAG target size) */
    .crop-handle::before {
      content: '';
      position: absolute;
      inset: -14px;
    }

    @media (max-width: 720px) {
      :host {
        padding: 10px 12px 84px 12px;
      }
      .mobile-app-header {
        display: flex;
        align-items: center;
        gap: 10px;
        margin-bottom: 10px;
        padding-bottom: 8px;
        border-bottom: 1px solid var(--divider-color, rgba(0, 0, 0, 0.12));
      }
      .mobile-menu-btn {
        width: 38px;
        height: 38px;
        border-radius: 10px;
        border: 1px solid var(--divider-color, rgba(0, 0, 0, 0.14));
        background: var(--card-background-color, #fff);
        color: var(--primary-text-color);
        font-size: 18px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        flex: 0 0 auto;
      }
      .mobile-app-title {
        font-size: 16px;
        font-weight: 700;
        color: var(--primary-text-color);
      }
      .tab-bar {
        position: fixed;
        top: auto;
        bottom: 0;
        left: 0;
        right: 0;
        z-index: 950;
        margin: 0;
        padding: 4px 4px calc(6px + env(safe-area-inset-bottom, 0px));
        display: grid;
        grid-template-columns: repeat(5, minmax(0, 1fr));
        gap: 2px;
        border-bottom: none;
        border-top: 1px solid var(--divider-color, rgba(0, 0, 0, 0.14));
        box-shadow: 0 -4px 16px rgba(0, 0, 0, 0.18);
      }
      .tab-btn {
        padding: 6px 2px;
        font-size: 10.5px;
        line-height: 1.15;
        text-align: center;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        border-bottom: none;
        border-top: 2px solid transparent;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 2px;
      }
      .tab-btn[data-tab="expansion_packs"] {
        font-size: 9.5px;
        letter-spacing: -0.02em;
      }
      .tab-btn[data-tab="walls"]::before { content: '🖼'; font-size: 15px; line-height: 1; }
      .tab-btn[data-tab="my_gallery"]::before { content: '👤'; font-size: 15px; line-height: 1; }
      .tab-btn[data-tab="art_gallery"]::before { content: '🎨'; font-size: 15px; line-height: 1; }
      .tab-btn[data-tab="widgets"]::before { content: '⚙'; font-size: 15px; line-height: 1; }
      .tab-btn[data-tab="expansion_packs"]::before { content: '📦'; font-size: 15px; line-height: 1; }
      .tab-btn.active {
        border-bottom-color: transparent;
        border-top-color: var(--primary-color, #3b82f6);
      }

      /* Wall switcher toolbar: stack on mobile so #wall-strip gets full width */
      #tab-walls > .lib-toolbar {
        flex-direction: column;
        align-items: stretch;
        gap: 8px;
        margin-bottom: 10px;
      }
      #tab-walls > .lib-toolbar > .lib-backend {
        width: 100%;
      }
      #tab-walls > .lib-toolbar > .lib-toolbar-actions {
        margin-left: 0;
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
      #tab-walls > .lib-toolbar > .lib-toolbar-actions > button {
        flex: 1 1 auto;
        font-size: 12.5px;
        padding: 7px 10px;
      }
      #tab-walls > .lib-toolbar > .lib-toolbar-actions > #settings-open-btn {
        flex: 0 0 auto;
      }

      /* Wall mobile layout: separate Content Mode (default) from Edit Layout Mode */
      #wall-editor {
        display: flex;
        flex-direction: column;
      }
      .wall-mobile-layout-btn {
        display: inline-flex;
      }
      .wall-layout-row {
        flex-direction: column;
        align-items: stretch;
      }
      .wall-canvas {
        width: 100%;
      }
      #wall-editor:not(.wall-layout-editing) .wall-layout-heading,
      #wall-editor:not(.wall-layout-editing) .wall-layout-desc,
      #wall-editor:not(.wall-layout-editing) .wall-zoom-hint,
      #wall-editor:not(.wall-layout-editing) #wall-grid-align-btn,
      #wall-editor:not(.wall-layout-editing) #wall-wallpaper-btn,
      #wall-editor:not(.wall-layout-editing) .wall-zoom-controls {
        display: none;
      }
      #wall-editor:not(.wall-layout-editing) .wall-layout-toolbar {
        margin-bottom: 4px !important;
        justify-content: flex-end;
      }
      #wall-editor:not(.wall-layout-editing) .wall-palette {
        display: none;
      }
      #wall-editor:not(.wall-layout-editing) .wall-canvas {
        touch-action: pan-y;
        display: none;
      }
      #wall-editor.wall-layout-editing .wall-palette {
        flex: 0 0 auto;
        min-height: auto;
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
      #wall-editor.wall-layout-editing .wall-canvas {
        display: block;
        width: 100%;
        min-height: 280px;
        touch-action: none;
      }
      .wall-frame-deck {
        display: flex;
        flex-direction: column;
        gap: 12px;
        margin-top: 6px;
      }
      .wall-scene-controls > .btns {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
      }
      .wall-scene-controls > .btns > button {
        width: 100%;
      }

      /* Slide-up bottom sheet for the Wall Image Picker */
      .wall-picker-overlay {
        background: rgba(15, 23, 42, 0.55);
        z-index: 1200;
      }
      .wall-picker-box {
        top: auto !important;
        bottom: 0 !important;
        left: 0 !important;
        right: 0 !important;
        transform: none !important;
        width: 100% !important;
        max-width: 100vw !important;
        max-height: 85dvh;
        border-radius: 18px 18px 0 0;
        display: flex;
        flex-direction: column;
      }
      .wall-picker-body {
        overflow-y: auto;
        max-height: calc(85dvh - 54px);
        padding: 12px 14px calc(20px + env(safe-area-inset-bottom, 0px));
      }
      #wall-image-picker-grid {
        max-height: none;
        overflow: visible;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 8px;
      }
      #wall-image-picker-grid .image-picker-cell {
        height: auto;
        aspect-ratio: 1 / 1;
      }

      /* Compact 2-column action grid in the Crop & Library Inspector modal */
      .editor-overlay {
        background: #0f172a;
        z-index: 1200;
        overflow-y: auto;
      }
      .editor-header {
        padding: 10px 14px;
      }
      .editor-stage {
        flex: 1 1 180px;
        min-height: 160px;
        margin: 0 12px;
      }
      .editor-controls {
        padding: 10px 14px calc(14px + env(safe-area-inset-bottom, 0px));
      }
      .editor-row {
        margin-bottom: 8px;
      }
      .editor-actions {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
      }
      .editor-actions > button {
        width: 100%;
        min-height: 38px;
        padding: 8px 10px;
        font-size: 13px;
      }

      /* De-cluttered 2-column photo grid in My Gallery / Art Gallery */
      #tab-my_gallery #lib-grid,
      #tab-art_gallery #art-grid,
      #tab-art_gallery #art-lib-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 10px;
      }
      .lib-card .btns {
        display: none;
      }
      .lib-card .preview-tags {
        flex-wrap: nowrap !important;
        overflow: hidden;
      }
      .lib-card .preview-tags span {
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .lib-card {
        cursor: pointer;
        padding: 10px;
      }
      .lib-thumb {
        height: 130px;
        margin-bottom: 6px;
      }
      .album-tile-actions {
        flex-wrap: wrap;
      }
      .album-tile-actions button {
        flex: 1 1 calc(50% - 4px);
        white-space: nowrap;
        padding: 6px 4px;
        font-size: 11.5px;
      }
      .lib-breadcrumb {
        flex-wrap: wrap;
        gap: 6px;
      }
      .lib-breadcrumb-title {
        flex: 1 1 auto;
        min-width: 80px;
      }

      /* Widgets & Schedules tab mobile layout */
      .schedule-card-row {
        flex-direction: column;
        align-items: stretch;
        gap: 10px;
        padding: 12px 14px;
      }
    }
  `;

  // -------------------------------------------------------------------------
  // Wall tile physical-scale helpers -- JS twin of walls.py's tile_dims()/
  // _physical_dims_inches()/_PX_PER_INCH. A frame's on-canvas tile size must
  // reflect its true physical size (a 31.5" panel visibly larger than a
  // 13.3" one), not just its pixel resolution -- two frame types can share a
  // resolution's aspect ratio while differing wildly in physical size.
  // Keep in lockstep with the Python side or wall layouts will render
  // differently in the two places that draw them.
  // -------------------------------------------------------------------------

  const WALL_TILE_TARGET_LONGEST = 140;
  const WALL_REFERENCE_DIAGONAL_IN = 13.3;
  const WALL_REFERENCE_RESOLUTION = [1200, 1600];

  // Meural/Samsung store a driver label in "size", not an inch figure --
  // but each driver only ever targets one real physical panel size today,
  // so the label itself implies a known diagonal (mirrors walls.py's
  // _KNOWN_DRIVER_DIAGONALS_IN -- keep both in sync).
  const WALL_KNOWN_DRIVER_DIAGONALS_IN = { meural: 27.0, samsung: 32.0 };

  function _wallParseDiagonalInches(sizeLabel) {
    if (typeof sizeLabel !== 'string') return null;
    if (Object.prototype.hasOwnProperty.call(WALL_KNOWN_DRIVER_DIAGONALS_IN, sizeLabel)) {
      return WALL_KNOWN_DRIVER_DIAGONALS_IN[sizeLabel];
    }
    const match = sizeLabel.trim().match(/^([\d.]+)/);
    return match ? parseFloat(match[1]) : null;
  }

  function _wallPhysicalDimsInches(diagonalIn, widthPx, heightPx) {
    const aspect = heightPx ? widthPx / heightPx : 1.0;
    const heightIn = diagonalIn / Math.sqrt(aspect * aspect + 1);
    return [heightIn * aspect, heightIn];
  }

  const WALL_PX_PER_INCH = (() => {
    const [refWIn, refHIn] = _wallPhysicalDimsInches(WALL_REFERENCE_DIAGONAL_IN, ...WALL_REFERENCE_RESOLUTION);
    return WALL_TILE_TARGET_LONGEST / Math.max(refWIn, refHIn);
  })();

  // View-only canvas zoom (never persisted -- a per-session convenience,
  // not layout state). 25%-250%, 10% per wheel notch/button click.
  const WALL_ZOOM_MIN = 0.25;
  const WALL_ZOOM_MAX = 2.5;
  const WALL_ZOOM_STEP = 0.1;

  // -------------------------------------------------------------------------
  // Panel element
  // -------------------------------------------------------------------------

  class DigitalFramesPanel extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: 'open' });
      this._frames   = [];   // [{ title, entityId, deviceId }]
      this._loaded   = false;
      this._stateMap = {};   // entityId → { battery, available }

      this._library      = [];        // [{ image_id, filename, content_type, resolutions, albums }]
      this._backend       = 'local';  // active library storage backend

      // image_id → blob: URL for the ?thumb= endpoint variant. One cache
      // shared by every grid (library, albums, scenes, walls, pickers),
      // kept for the panel's lifetime so re-renders reuse the already-
      // downloaded thumbnail instead of refetching; entries are evicted
      // only when the image itself is deleted (see _evictThumb).
      this._thumbUrls    = {};
      this._thumbFetches = {};        // image_id → in-flight fetch promise (dedupes concurrent tiles)

      // Uncached thumbnails load lazily: tiles register with this observer
      // and only fetch once they scroll near the viewport, through a small
      // concurrency-capped queue -- so a big grid doesn't fire one fetch
      // per photo up front, and grids in hidden tabs (display:none never
      // intersects) cost nothing until the tab is opened. Cache hits skip
      // all of this and paint synchronously (see _loadThumbnail).
      this._thumbQueue  = [];   // [{ imageId, container }] waiting for a fetch slot
      this._thumbActive = 0;    // thumbnail fetches currently in flight
      this._thumbObserver = this._makeThumbObserver();

      // Every window/document-level listener is registered with this
      // controller's signal so disconnecting the panel (navigating to
      // another HA panel) severs them all at once -- without this, each
      // visit left behind global listeners closing over the whole detached
      // shadow tree. See disconnectedCallback/_dispose/_revive.
      this._abort = new AbortController();
      this._disposed = false;      // true after _dispose ran (detached for real)
      this._disposeTimer = null;   // pending deferred dispose, cancellable by a same-tick reattach

      this._albums        = [];       // [{ name, count, cover_image_id }]
      this._currentAlbum  = null;     // null = album folder view; a name = viewing that album
      this._librarySort   = 'uploaded_desc';  // matches library_http.py's default -- last uploaded first
      this._libraryLoadToken = 0;     // incremented per _loadLibrary call -- lets a stale
                                       // (superseded) fetch detect it and skip committing its result
      this._albumPickerImage = null;  // image currently open in the "Add to Album" picker
      this._albumCreateSelected = new Set();  // image_ids selected in the "Create Album" picker

      this._librarySelectMode = false;  // true = photo grid is in multi-select-for-delete mode
      this._librarySelected   = new Set();  // image_ids selected while in that mode

      this._packerOverride = null;         // 'legacy' | 'fast' | null -- see ?packer in _init
      this._packTestSelectedImage = null;  // image_id picked in the ?packtest modal

      this._scenes        = [];       // [{ scene_id, name, mappings: { entry_id: image_id }, source }]

      // Scheduled events (see schedules_http.py). Loaded lazily when the
      // calendar popup opens and refreshed after every create/edit/delete.
      this._schedules = [];            // [{ schedule_id, name, enabled, action, trigger, status, fired_late, next_fire_at }]
      this._scheduleDialog = null;     // { action, editingId } while the schedule dialog is open, else null
      this._scheduleDialogImages = []; // library images loaded into the dialog's own image grid
      this._calMonth = null;           // Date (1st of month) shown in the calendar popup, else null
      this._calSelectedDay = null;     // 'YYYY-MM-DD' whose events are listed under the grid, else null

      // Initial-load health. A transient HA restart/reconnect window must
      // never paint a believably-empty dashboard (or trigger zero-state
      // messaging like the onboarding tour) -- each init load retries with
      // backoff, and a load that never recovered is recorded here so
      // everything built on "emptiness" knows the data is UNKNOWN, not
      // absent. Delays are an instance field so tests can shorten them.
      this._initLoadErrors = new Set();   // loader names that exhausted their retries
      this._initRetriesActive = 0;        // loads currently sleeping before a retry
      this._initRetryDelays = [1000, 2000, 4000];

      this._scenePacks    = [];       // [{ id, name, description, categories, license, cover, images, installed, scene_created }]
      this._scenePacksLoadedAt = 0;   // Date.now() of the last successful catalog fetch -- see _refreshScenePacksIfStale
      this._galleryCatalog = {};      // { schema_version, catalog_version, ... } Phase 7
      this._gallerySearch = '';       // Gallery search query
      this._skills = [];              // [{ skill_id, name, content_mode, config }] -- loaded at boot and refreshed on tab activation, see _setTab; also feeds the wall picker's Skills section
      this._activeTab     = 'walls'; // 'walls' | 'my_gallery' | 'art_gallery' | 'widgets' | 'expansion_packs'
      this._packCategory  = null;     // null = category-tile view; otherwise the category id being browsed
      this._packCategoryView = 'root'; // 'root' | 'curated_art' | 'widgets'
      this._packPreview   = null;     // { pack, index } while the read-only image gallery is open, else null

      // The Scenes tab *is* the Walls workflow -- a wall is just a saved
      // layout (frame positions) that the same canvas previews a scene
      // (frame->image mappings) against. See _renderWallsSubview.
      this._walls          = [];      // [{ wall_id, name, placements: { entry_id: {x, y} }, excluded }]
      this._activeWallId   = null;    // wall_id currently open in the Walls sub-view
      this._wallPlacements = {};      // working copy of the active wall's placements while editing layout
      this._wallExcluded   = [];      // working copy of the active wall's removal tombstones (default wall)
      this._wallDrag        = null;   // in-progress palette/tile pointer drag, or null

      // Wallpaper mode: a second skin over the same #wall-canvas/drag
      // machinery below (_wallBeginDrag, _onWallPointerUp, ...) -- frames
      // become transparent windows over one shared background image
      // instead of per-frame thumbnails. A "wallpaper" isn't a separate
      // entity: saving one just creates/updates an ordinary Scene whose
      // mappings are image_crop entries sharing this image_id, plus a
      // `wallpaper` field recording the image's rect (see Scene.wallpaper
      // in scenes.py) purely so re-opening this editor restores it.
      this._wallWallpaperMode = false;   // are we currently in wallpaper-editing view?
      // The background image's rect is completely independent of frame
      // placement -- {imageId, x, y, width, height, aspectRatio, sceneId,
      // sceneName (the scene being edited in place, or null/null for
      // "new")} in the same wall-canvas-px space as _wallPlacements. Dragging a frame
      // only changes which part of this fixed rect its window reveals; it
      // never changes the rect itself (an earlier version of this feature
      // stretched the "image" to fit the frames' bounding box, which
      // resized/distorted it every time a frame moved -- a real bug).
      this._wallWallpaperEdit = null;
      this._wallpaperDrag = null;        // in-progress image pan/resize pointer drag, or null
      this._wallActiveSceneId = null;    // scene_id loaded for preview on this wall, or null
      this._wallPendingMappings = {};    // entry_id -> image_id ('' = explicitly cleared) touched this session,
                                          // overlaid on the active scene's own mappings -- see _wallEffectiveMapping
      this._wallPendingPickAlbum = {};   // entry_id -> the album filter value active in the picker when that
                                          // pending pick was made ('' = "All Photos") -- see _wallSceneAlbumLock
      this._wallImagePickerEntryId = null; // entry_id whose "choose an image" picker is open, or null
      this._wallImagePickerToken = 0;      // incremented per open -- lets a stale fetch detect it's superseded
      this._wallPickerSelectedFile = null; // raw photo staged for the picker's Send button, or null
      this._wallSelection = new Set();     // entry_ids selected on the canvas (arrow-nudge/group-move/align);
                                           // plain click = one, shift/ctrl-click toggles, marquee drags many
      this._wallMarquee = null;            // in-progress rubber-band selection drag, or null
      this._wallSaveTimer = null;          // pending debounced layout auto-save, or null

      // Canvas pan/zoom (view-only -- never saved with the layout).
      this._wallZoom = 1;                  // 1 = 100%
      this._wallPanState = null;           // in-progress pan (spacebar/middle-click/two-finger), or null
      this._wallSpaceHeld = false;         // spacebar currently held -- arms left-drag panning
      this._wallActiveTouches = new Map(); // touch pointerId -> {x, y}, tracked for two-finger pan

      this._onWallPointerMove = this._onWallPointerMove.bind(this);
      this._onWallPointerUp   = this._onWallPointerUp.bind(this);
      this._onWallKeydown     = this._onWallKeydown.bind(this);
      this._onWallMarqueeMove = this._onWallMarqueeMove.bind(this);
      this._onWallMarqueeUp   = this._onWallMarqueeUp.bind(this);
      this._onWallpaperImagePointerMove = this._onWallpaperImagePointerMove.bind(this);
      this._onWallpaperImagePointerUp   = this._onWallpaperImagePointerUp.bind(this);
      this._onWallPanPointerMove = this._onWallPanPointerMove.bind(this);
      this._onWallPanPointerUp   = this._onWallPanPointerUp.bind(this);
      this._onWallWheel          = this._onWallWheel.bind(this);
      this._onWallSpaceKeydown   = this._onWallSpaceKeydown.bind(this);
      this._onWallSpaceKeyup     = this._onWallSpaceKeyup.bind(this);

      // Embedded config/options flow state (the panel drives HA's own
      // data_entry_flow REST API instead of navigating to Settings).
      this._flowModal = null;         // { base, flowId, userInitiated, onDone, step } while open, else null
      this._flowTranslations = null;  // merged config+options translation resources, fetched once

      // First-run onboarding: { step: 1..6, storage, framesAdded } while
      // the wizard is open, else null. Opens for admins until the
      // server-side completion flag is set (see _maybeOpenOnboarding).
      this._onboarding = null;
      this._frameSettingsTarget = null;  // frame whose settings menu is open, else null
      this._discoveredFlows = {};     // flow_id → in-progress discovery flow (banner data)
      this._flowSubUnsub = null;      // unsubscribe fn for config_entries/flow/subscribe, else null

      this._editorState = null;   // active crop-editor session, or null when closed
      this._editorDrag  = null;   // in-progress pointer drag, or null
      this._editorRenderRaf = null; // pending crop-box render frame, or null
      this._editorImgUrl = null;  // blob: URL for the editor's full-size image
      this._onEditorPointerMove = this._onEditorPointerMove.bind(this);
      this._onEditorPointerUp   = this._onEditorPointerUp.bind(this);
    }

    // -----------------------------------------------------------------------
    // Element lifecycle: sever global listeners + release blob memory when
    // the panel leaves the DOM (HA navigations), and recover if it returns.
    // -----------------------------------------------------------------------

    _makeThumbObserver() {
      if (typeof IntersectionObserver === 'undefined') return null;
      return new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          this._thumbObserver.unobserve(entry.target);
          const imageId = entry.target._fraimicThumbId;
          if (imageId) this._enqueueThumbFetch(imageId, entry.target);
        }
      }, { rootMargin: '200px' });
    }

    disconnectedCallback() {
      // Defer: a same-tick detach/reattach (the surrounding app moving
      // nodes) must not tear anything down. connectedCallback cancels this.
      this._disposeTimer = setTimeout(() => {
        this._disposeTimer = null;
        this._dispose();
      }, 0);
    }

    connectedCallback() {
      if (this._disposeTimer) {
        clearTimeout(this._disposeTimer);
        this._disposeTimer = null;
      }
      if (this._disposed) this._revive();
    }

    _dispose() {
      this._disposed = true;
      this._abort.abort();
      if (this._flowSubUnsub) {
        // The flow subscription lives on the shared hass websocket, not
        // this element -- left connected it would fire renders against a
        // detached shadow tree forever.
        try { this._flowSubUnsub(); } catch (err) { /* connection already gone */ }
        this._flowSubUnsub = null;
      }
      if (this._thumbObserver) this._thumbObserver.disconnect();
      if (this._wallDrag) {
        if (this._wallDrag.ghost) this._wallDrag.ghost.remove();
        if (this._wallDrag.group) for (const m of this._wallDrag.group) m.ghost.remove();
        this._wallDrag = null;
      }
      if (this._wallMarquee) {
        this._wallMarquee.box.remove();
        this._wallMarquee = null;
      }
      this._editorDrag = null;
      // blob: URLs are registered on the document, not this element -- left
      // unrevoked they'd keep every thumbnail's bytes alive until a full
      // page reload, once per panel visit.
      for (const url of Object.values(this._thumbUrls)) URL.revokeObjectURL(url);
      this._thumbUrls = {};
      this._thumbFetches = {};
      this._thumbQueue = [];
      if (this._editorImgUrl) {
        URL.revokeObjectURL(this._editorImgUrl);
        this._editorImgUrl = null;
      }
    }

    // Defensive: today's HA recreates a custom panel element per visit, but
    // if this exact element ever re-enters the DOM, put it back in working
    // order instead of leaving dead listeners and revoked image URLs.
    _revive() {
      this._disposed = false;
      this._abort = new AbortController();
      this._thumbObserver = this._makeThumbObserver();
      this._addGlobalListeners();
      this._subscribeDiscoveredFlows();
      if (!this._loaded) return;
      // Grid <img>s still point at revoked blob: URLs -- re-render from
      // in-memory state so tiles re-register with the observer and refetch
      // (cheap: server-side disk thumbnail cache + browser HTTP cache).
      this._renderDashboard();
      this._renderLibrary();
      this._renderScenePacks();
      // Fire-and-forget: reconnecting (e.g. navigating away in the HA
      // sidebar and back) is another point where the Add-ons catalog would
      // otherwise sit stale indefinitely -- see _refreshScenePacksIfStale.
      this._refreshScenePacksIfStale();
    }

    // The three long-lived window/document listeners the panel needs.
    // Handler fields are created by _wireUploadModal/_wirePackPreview (run
    // once in _init); registration is separate so _revive can re-attach
    // them under the replacement AbortController.
    _addGlobalListeners() {
      const signal = this._abort.signal;
      // Arrow-key nudging for the selected wall tile. Capture phase on
      // purpose: it runs on the way DOWN from window to the target, so no
      // component between us and the focused element (HA's sidebar list
      // consumes arrow keys for its own navigation) can stopPropagation
      // it away from us. Guards in _onWallKeydown keep it polite.
      window.addEventListener('keydown', this._onWallKeydown, { signal, capture: true });
      window.addEventListener('popstate', () => this._applyStateFromUrl(), { signal });
      if (this._sweepUploadInput) {
        window.addEventListener('focus', this._sweepUploadInput, { signal });
        document.addEventListener('visibilitychange', this._onDocVisibility, { signal });
      }
      if (this._onPackPreviewKeydown) {
        window.addEventListener('keydown', this._onPackPreviewKeydown, { signal });
      }
    }

    // HA sets this whenever state changes.
    set hass(hass) {
      this._hass = hass;

      if (!this._loaded) {
        this._loaded = true;
        this._init();
      } else {
        this._tickAllStatus();
      }
    }

    // -----------------------------------------------------------------------

    async _init() {
      // Hidden A/B test switches for the fast bin packer:
      //   /fraimic?packtest      -- guided one-image-two-frames test modal
      //                             (opens automatically once data loads)
      //   /fraimic?packer=fast   -- every Library "Send" carries this
      //   /fraimic?packer=legacy    packing-method override instead
      // Both make the backend bypass the .bin cache and convert fresh with
      // the requested packer, so the physical panels can be compared.
      let packTestRequested = false;
      try {
        const params = new URLSearchParams(window.location.search);
        packTestRequested = params.has('packtest');
        const packer = params.get('packer');
        this._packerOverride = (packer === 'fast' || packer === 'legacy') ? packer : null;
      } catch (err) {
        this._packerOverride = null;
      }
      if (this._packerOverride) {
        console.info(`[fraimic-panel] packer override active: ${this._packerOverride} (bin cache bypassed for library sends)`);
      }

      this._buildShell();
      this._wireNav();
      this._wireLibraryToolbar();
      this._wireEditor();
      this._wirePackPreview();
      this._wireUploadModal();
      this._wireAlbumPicker();
      this._wireVoicePicker();
      this._wireTagsPicker();
      this._wireAlbumCreate();
      this._wireFlowModal();
      this._wireFrameSettingsMenu();
      this._wireSettingsModal();
      this._wireOnboarding();
      this._wireWallToolbar();
      this._wireWallImagePicker();
      this._wireScheduleUI();
      this._wirePackTest();
      this._addGlobalListeners();
      this._subscribeDiscoveredFlows();
      // Fire every tab's data load concurrently and render each section as
      // its data lands -- these are independent endpoints, and awaiting
      // them serially made first paint wait on the sum of all round trips
      // (the old behavior). Render order below still preserves each
      // section's data dependencies (walls also needs frames, which is
      // awaited first).
      const framesP  = this._withInitRetry('frames',  () => this._discoverFrames());
      const packsP   = this._withInitRetry('packs',   () => this._loadScenePacks());
      const backendP = this._withInitRetry('backend', () => this._loadBackendSettings());
      const albumsP  = this._withInitRetry('albums',  () => this._loadAlbums());
      const scenesP  = this._withInitRetry('scenes',  () => this._loadScenes());
      const wallsP   = this._withInitRetry('walls',   () => this._loadWalls());
      const xotdP    = this._withInitRetry('xotd',    () => this._loadXotdInstances());
      // Update banner: non-blocking — never holds first paint for GitHub.
      this._refreshUpdateBanner();

      await framesP;
      await Promise.all([backendP, albumsP]);
      this._renderLibrary();
      await Promise.all([scenesP, wallsP]);
      // Land on the default "All Frames" wall (backend-guaranteed to exist
      // and to hold a placement for every configured frame).
      if (!this._activeWallId && this._walls.length) {
        const initial = this._defaultWall() || this._walls[0];
        this._activeWallId = initial.wall_id;
        this._wallPlacements = JSON.parse(JSON.stringify(initial.placements || {}));
        this._wallExcluded = [...(initial.excluded || [])];
        if (initial.kind === 'default') {
          this._defaultWallOriginalPlacements = JSON.parse(JSON.stringify(initial.placements || {}));
        } else {
          this._defaultWallOriginalPlacements = null;
        }
      }
      this._renderDashboard();
      // Deep links target wall tiles, so this must wait for the walls
      // render above.
      this._handleDeepLink();
      // First run? Offer the 6-step wizard (admins, until someone
      // completes or skips it) or, at zero frames, a pointer to an admin
      // (everyone else) -- on top of the rendered dashboard.
      this._maybeOpenOnboarding();
      await xotdP;
      this._renderXotdInstances();
      await packsP;
      this._renderScenePacks();

      // Needs frames + albums, both awaited above.
      if (packTestRequested) this._openPackTestModal();
    }

    // Coming from a device page's "Visit" link (/fraimic?entry=<entry_id>):
    // select and scroll to that frame's tile on the dashboard wall.
    _handleDeepLink() {
      let entryId;
      try {
        entryId = new URLSearchParams(window.location.search).get('entry');
      } catch (err) {
        return;
      }
      if (!entryId) return;

      const canvas = this.shadowRoot.getElementById('wall-canvas');
      const tile = canvas && this._wallTileEl(canvas, entryId);
      if (!tile) return;

      this._setTab('walls');
      this._wallSelectTile(entryId);
      tile.scrollIntoView({ behavior: 'smooth', block: 'center' });
      tile.classList.add('deep-link-highlight');
      setTimeout(() => tile.classList.remove('deep-link-highlight'), 3000);
    }

    // -----------------------------------------------------------------------
    // Tab bar: Dashboard / Gallery / Live
    // -----------------------------------------------------------------------

    // Mirrors HA frontend's own navigate() helper: history.pushState must
    // happen BEFORE firing 'location-changed', since the app-router re-reads
    // window.location to decide what to render. Firing the event alone
    // (the old bug here) leaves the URL unchanged, so the router sees no
    // difference and does nothing.
    _navigate(path) {
      try {
        window.parent.history.pushState(null, '', path);
        window.parent.dispatchEvent(new CustomEvent('location-changed', {
          detail: { replace: false },
        }));
      } catch (err) {
        window.parent.location.href = path;
      }
    }

    _pushState(replace = false) {
      try {
        const params = new URLSearchParams();
        if (this._activeTab) params.set('tab', this._activeTab);
        
        if (this._activeTab === 'expansion_packs') {
          if (this._packCategoryView) params.set('pack_view', this._packCategoryView);
          if (this._packCategory) params.set('pack_cat', this._packCategory);
          if (this._packPreview) {
            params.set('pack_preview', this._packPreview.pack.id);
            params.set('pack_preview_idx', String(this._packPreview.index));
          }
        } else if (this._activeTab === 'my_gallery' || this._activeTab === 'art_gallery') {
          if (this._currentAlbum) params.set('album', this._currentAlbum);
        }
        
        const newSearch = params.toString();
        const newUrl = window.location.pathname + (newSearch ? '?' + newSearch : '');
        
        if (window.location.search !== (newSearch ? '?' + newSearch : '')) {
          if (replace) {
            window.history.replaceState(null, '', newUrl);
          } else {
            window.history.pushState(null, '', newUrl);
          }
        }
      } catch (err) {
        console.error('[fraimic-panel] failed to push state:', err);
      }
    }

    async _applyStateFromUrl() {
      try {
        const params = new URLSearchParams(window.location.search);
        const tab = params.get('tab') || 'walls';
        const packView = params.get('pack_view') || 'root';
        const packCat = params.get('pack_cat');
        const packPreviewId = params.get('pack_preview');
        const packPreviewIdx = parseInt(params.get('pack_preview_idx') || '0', 10);
        const album = params.get('album');
        
        // 1. Apply active tab
        if (this._activeTab !== tab) {
          this._setTab(tab, true); // skipPushState = true
        }
        
        // 2. Apply album state (for my_gallery / art_gallery)
        if (tab === 'my_gallery' || tab === 'art_gallery') {
          if (album) {
            if (this._currentAlbum !== album) {
              const token = (this._libraryLoadToken = (this._libraryLoadToken || 0) + 1);
              await this._loadLibrary(album, token);
              if (token === this._libraryLoadToken) {
                this._currentAlbum = album;
                this._renderLibrary();
              }
            }
          } else {
            if (this._currentAlbum !== null) {
              this._currentAlbum = null;
              this._renderLibrary();
            }
          }
        }
        
        // 3. Apply expansion packs sub-state
        if (tab === 'expansion_packs') {
          this._packCategoryView = packView;
          this._packCategory = packCat;
          
          if (packPreviewId) {
            const pack = (this._scenePacks || []).find(p => p.id === packPreviewId);
            if (pack) {
              if (!this._packPreview || this._packPreview.pack.id !== packPreviewId || this._packPreview.index !== packPreviewIdx) {
                this._openPackPreview(pack, packPreviewIdx, true);
              }
            } else {
              this._closePackPreview(true);
            }
          } else {
            this._closePackPreview(true);
          }
          
          this._renderScenePacks();
        }
      } catch (err) {
        console.error('[fraimic-panel] failed to apply state from URL:', err);
      }
    }

    _wireNav() {
      const haMenuBtn = this.shadowRoot.getElementById('ha-menu-btn');
      if (haMenuBtn) {
        haMenuBtn.addEventListener('click', () => {
          this.dispatchEvent(new CustomEvent('hass-toggle-menu', { bubbles: true, composed: true }));
        });
      }
      this.shadowRoot.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', () => this._setTab(btn.dataset.tab));
      });
      const offerSaveBtn = this.shadowRoot.getElementById('wall-offer-save-btn');
      if (offerSaveBtn) {
        offerSaveBtn.addEventListener('click', () => this._saveAsCustomWall());
      }
      const addBtn = this.shadowRoot.getElementById('frame-add-btn');
      if (addBtn) {
        addBtn.addEventListener('click', () => this._openAddFrameFlow());
        // Admin-gated: the config-entry APIs behind the embedded flow are
        // @require_admin server-side.
        if (!this._isAdmin()) addBtn.style.display = 'none';
      }
      const libraryBtn = this.shadowRoot.getElementById('library-open-btn');
      if (libraryBtn) libraryBtn.addEventListener('click', () => this._openLibraryModal());
      const composeMessageBtn = this.shadowRoot.getElementById('compose-message-btn');
      if (composeMessageBtn) composeMessageBtn.addEventListener('click', () => this._openMessageComposeModal());

      const createWidgetBtn = this.shadowRoot.getElementById('create-widget-btn');
      if (createWidgetBtn) createWidgetBtn.addEventListener('click', () => this._openWidgetTypeModal());

      const openCalFromWidgetsBtn = this.shadowRoot.getElementById('open-calendar-from-widgets-btn');
      if (openCalFromWidgetsBtn) openCalFromWidgetsBtn.addEventListener('click', () => this._openScheduleCalendar());

      const widgetTypeClose = this.shadowRoot.getElementById('widget-type-modal-close');
      if (widgetTypeClose) widgetTypeClose.addEventListener('click', () => this._closeWidgetTypeModal());

      const widgetTypeOverlay = this.shadowRoot.getElementById('widget-type-modal-overlay');
      if (widgetTypeOverlay) {
        widgetTypeOverlay.addEventListener('click', (e) => {
          if (e.target === widgetTypeOverlay) this._closeWidgetTypeModal();
        });
      }

      this._renderXotdModeTiles();
      const gallerySearch = this.shadowRoot.getElementById('gallery-search');
      if (gallerySearch) {
        gallerySearch.addEventListener('input', () => {
          this._gallerySearch = (gallerySearch.value || '').trim().toLowerCase();
          this._renderScenePacks();
        });
      }

      // Wire Expansion Packs hub tiles
      const hubArt = this.shadowRoot.getElementById('hub-tile-art');
      if (hubArt) {
        hubArt.addEventListener('click', () => {
          this._packCategoryView = 'curated_art';
          this._packCategory = null;
          this._pushState();
          this._renderScenePacks();
        });
      }
      const hubWidgets = this.shadowRoot.getElementById('hub-tile-widgets');
      if (hubWidgets) {
        hubWidgets.addEventListener('click', () => {
          this._packCategoryView = 'widgets';
          this._pushState();
          this._renderScenePacks();
        });
      }
      const artBack = this.shadowRoot.getElementById('addons-art-back-btn');
      if (artBack) {
        artBack.addEventListener('click', () => {
          this._packCategoryView = 'root';
          this._packCategory = null;
          this._pushState();
          this._renderScenePacks();
        });
      }
      const widgetsBack = this.shadowRoot.getElementById('addons-widgets-back-btn');
      if (widgetsBack) {
        widgetsBack.addEventListener('click', () => {
          this._packCategoryView = 'root';
          this._pushState();
          this._renderScenePacks();
        });
      }

      this._applyStateFromUrl();
    }

    _setTab(name, skipPushState = false) {
      this._activeTab = name;
      const root = this.shadowRoot;
      ['walls', 'my_gallery', 'art_gallery', 'widgets', 'expansion_packs'].forEach(tab => {
        const content = root.getElementById(`tab-${tab}`);
        const btn     = root.querySelector(`.tab-btn[data-tab="${tab}"]`);
        if (content) content.classList.toggle('active', tab === name);
        if (btn)     btn.classList.toggle('active', tab === name);
      });

      if (!skipPushState) {
        this._pushState();
      }

      // Fire-and-forget: keeps the tab switch itself synchronous/instant,
      // re-rendering once the (throttled) refetch resolves.
      if (name === 'expansion_packs') this._refreshScenePacksIfStale();
      if (name === 'my_gallery' || name === 'art_gallery') {
        this._currentAlbum = null;
        this._renderLibrary();
      }
      if (name === 'widgets') {
        this._renderXotdModeTiles();
        this._loadSchedules().then(() => this._renderActiveSchedulesSection());
        this._loadXotdInstances().then(() => this._renderXotdInstances());
      }
      if (name === 'walls') {
        const active = this._activeWall();
        if (active && active.kind === 'default') {
          this._openWall(this._activeWallId);
        }
      }
    }

    _buildShell() {
      this.shadowRoot.innerHTML = `
        <style>${CSS}</style>

        <div class="mobile-app-header" id="mobile-app-header">
          <button class="mobile-menu-btn" id="ha-menu-btn" title="Open Home Assistant menu" aria-label="Open Home Assistant menu">☰</button>
          <span class="mobile-app-title">Digital Frames</span>
        </div>

        <div class="tab-bar" id="tab-bar">
          <button class="tab-btn active" data-tab="walls">Walls</button>
          <button class="tab-btn" data-tab="my_gallery">My Gallery</button>
          <button class="tab-btn" data-tab="art_gallery">Art Gallery</button>
          <button class="tab-btn" data-tab="widgets">Widgets</button>
          <button class="tab-btn" data-tab="expansion_packs">Expansion Packs</button>
        </div>

        <div class="tab-content active" id="tab-walls">
        <div class="update-banner" id="update-banner" style="display:none" role="status"></div>
        <div class="discovery-banner" id="discovery-banner" style="display:none"></div>
        <div class="lib-toolbar">
          <div class="lib-backend">
            <span style="font-size:12px;font-weight:600;color:var(--secondary-text-color);text-transform:uppercase;letter-spacing:.05em;white-space:nowrap;flex-shrink:0">Wall</span>
            <div id="wall-strip" style="display:flex;gap:8px;overflow-x:auto;padding:4px 2px;scrollbar-width:none;flex:1;min-width:0"></div>
          </div>
          <div class="lib-toolbar-actions">
            <button class="btn-ghost" id="wall-new-btn" style="flex:0 0 auto">＋ New Wall</button>
            <button class="btn-ghost" id="wall-delete-btn" style="flex:0 0 auto;display:none">🗑 Delete Wall</button>
            <button class="btn-primary" id="frame-add-btn" style="flex:0 0 auto">＋ Add Frame</button>
            <button class="btn-ghost" id="settings-open-btn" style="flex:0 0 auto" title="Settings (storage, updates)">⚙</button>
          </div>
        </div>
        <div class="feedback" id="wall-fb"></div>
        <div class="wall-offer-banner" id="wall-offer-banner" style="display:none">
          <span style="flex: 1 1 auto; line-height: 1.4;">You've modified the All Frames wall. Save your layout as a custom wall to keep it.</span>
          <button class="btn-primary" id="wall-offer-save-btn" style="flex: 0 0 auto; padding: 6px 12px; font-size: 12px;">Save as Custom Wall</button>
        </div>

        <div id="wall-editor">
          <h3 class="wall-layout-heading" style="margin:16px 0 6px;font-size:14px">Layout</h3>
          <p class="wall-layout-desc" style="font-size:12px;color:var(--secondary-text-color);margin:0 0 10px">
            Drag a frame from the palette onto the wall, then drag a placed frame to
            reposition it — positions snap to a grid, save automatically, and tiles
            can't overlap. Click a tile to select it, then nudge it with the arrow
            keys. A frame works the same whether it's on the wall or still in the
            palette — click it either way to choose its image.
          </p>
          <div class="wall-layout-toolbar" style="margin-bottom:12px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <button class="btn-ghost wall-mobile-layout-btn" id="wall-mobile-layout-btn" title="Toggle between locked Content Mode and unlocked Layout Edit Mode on mobile">✎ Edit Layout</button>
            <button class="btn-ghost" id="wall-grid-align-btn" title="Align all placed frames on this wall to a clean grid layout">⧉ Align Wall to Grid</button>
            <button class="btn-ghost" id="wall-wallpaper-btn" title="Place one image across this wall's frames as a shared, independently zoomable/pannable background">🖼 Wallpaper</button>
            <button class="btn-ghost" id="wall-wallpaper-choose-btn" style="display:none" title="Choose (or change) the wallpaper image">🖼 Choose Image…</button>
            <span class="wall-zoom-controls">
              <button class="btn-ghost" id="wall-zoom-out-btn" title="Zoom out">−</button>
              <span class="wall-zoom-label" id="wall-zoom-label">100%</span>
              <button class="btn-ghost" id="wall-zoom-in-btn" title="Zoom in">+</button>
              <button class="btn-ghost" id="wall-zoom-reset-btn" title="Reset zoom to 100%">⟲ Reset Zoom</button>
            </span>
          </div>
          <p class="wall-zoom-hint" style="font-size:11px;color:var(--secondary-text-color);margin:-6px 0 10px">
            💡 Zoom: Ctrl/Cmd + scroll wheel, or the buttons above. Pan: hold Space and drag,
            middle-click drag, or a two-finger drag on touch.
          </p>
          <p id="wall-wallpaper-hint" style="display:none;font-size:12px;color:var(--secondary-text-color);margin:-6px 0 10px">
            💡 Drag the image to pan it, drag its blue corner handle to zoom (aspect ratio locked) -- moving a
            <em>frame</em> only changes which part of the image that frame shows, never the image itself.
          </p>
          <!-- Appears when 2+ tiles are selected (shift-click or a
               rubber-band drag on empty canvas). Alignment is to the
               selection's own extent -- outermost edge, or the bounding
               box midline for Middle/Center. -->
          <div class="wall-align-toolbar" id="wall-align-toolbar" style="display:none">
            <span class="wall-align-count" id="wall-align-count"></span>
            <button data-align="left" title="Align left edges">⇤ Left</button>
            <button data-align="center" title="Align horizontal centers">⇹ Center</button>
            <button data-align="right" title="Align right edges">⇥ Right</button>
            <span class="wall-align-sep"></span>
            <button data-align="top" title="Align top edges">⤒ Top</button>
            <button data-align="middle" title="Align vertical middles">⇳ Middle</button>
            <button data-align="bottom" title="Align bottom edges">⤓ Bottom</button>
          </div>
          <div class="wall-layout-row">
            <div class="wall-palette" id="wall-palette"></div>
            <div class="wall-canvas" id="wall-canvas"></div>
          </div>
          <div class="wall-frame-deck" id="wall-frame-deck"></div>

          <!-- The Photo Library entry point: a bookshelf sitting under the
               gallery wall, like the console table under real hung frames.
               Opens the same library modal it always did. A div (not a
               button) because two interactive things now live on the shelf
               -- the library button and the desk calendar (scheduled
               events) standing among the books -- and a button can't nest
               a button. -->
          <div class="library-shelf">
            <button class="shelf-main" id="library-open-btn" title="Open the photo library">
              <div class="shelf-books">
                <span class="book"></span><span class="book"></span><span class="book"></span>
                <span class="book"></span><span class="book leaning"></span>
                <span class="book-stack"><i></i><i></i></span>
                <span class="shelf-photo">🖼</span>
                <span class="book"></span><span class="book"></span><span class="book"></span>
                <span class="book"></span><span class="book"></span><span class="book"></span>
                <span class="book"></span><span class="book"></span>
              </div>
              <div class="shelf-board"></div>
              <div class="shelf-label">
                <strong>📚 Photo Library</strong>
                <span>Browse albums, upload and organize your photos</span>
              </div>
            </button>
            <!-- A desk calendar standing on the shelf: today's date on its
                 leaf, opens the scheduled-events popup. -->
            <button class="shelf-calendar" id="schedule-calendar-btn" title="Scheduled events">
              <span class="shelf-calendar-month" id="shelf-calendar-month"></span>
              <span class="shelf-calendar-day" id="shelf-calendar-day"></span>
            </button>
          </div>

          <div class="wall-scene-controls">
            <h3 style="margin:22px 0 6px;font-size:14px">Select a Scene</h3>
            <div class="modal-row" style="max-width:320px">
              <label for="wall-scene-select">Scene</label>
              <select id="wall-scene-select"><option value="">Create New…</option></select>
            </div>
            <div class="wall-lock-hint" id="wall-lock-hint" style="display:none"></div>

            <div class="btns" style="margin-top:10px">
              <button class="btn-primary" id="wall-send-btn">▶ Send to Frames</button>
              <button class="btn-ghost" id="wall-schedule-btn" title="Send this scene at a future time">🗓 Schedule…</button>
              <button class="btn-primary" id="wall-save-scene-btn">Save Scene</button>
              <button class="btn-ghost" id="wall-clear-all-btn" title="Clear every frame's image assignment (the physical frames are untouched until you send)">✕ Clear All</button>
              <button class="btn-ghost" id="wall-delete-scene-btn" style="display:none">🗑 Delete Scene</button>
            </div>
            <div class="feedback" id="wall-scene-fb"></div>
          </div>
        </div>
        </div><!-- /tab-walls -->

        <div class="tab-content" id="tab-my_gallery">
          <div class="lib-toolbar">
            <h3 style="margin:0;flex:1 1 auto">👤 My Gallery</h3>
            <div class="lib-toolbar-actions">
              <button class="btn-primary" id="lib-upload-btn" style="flex:0 0 auto">⬆ Upload to Gallery</button>
              <button class="btn-ghost" id="album-create-btn" style="flex:0 0 auto">＋ Create Album</button>
              <button class="btn-ghost" id="lib-discover-btn" style="display:none;flex:0 0 auto"
                title="Adopt photos dropped into the Digital Frames Library/inbox folder in Dropbox">🔍 Discover</button>
            </div>
          </div>
          <div class="feedback" id="lib-fb"></div>
          <div class="lib-breadcrumb" id="lib-breadcrumb">
            <button id="lib-back-btn">← Albums</button>
            <span class="lib-breadcrumb-title" id="lib-breadcrumb-title"></span>
            <select id="lib-sort-select" style="margin-left:auto;flex:0 0 auto" title="Sort photos">
              <option value="uploaded_desc">Last uploaded first</option>
              <option value="uploaded_asc">First uploaded first</option>
              <option value="name_asc">Name (A-Z)</option>
              <option value="name_desc">Name (Z-A)</option>
            </select>
            <button class="btn-ghost" id="lib-select-toggle" style="flex:0 0 auto">☑ Select</button>
          </div>
          <div class="lib-toolbar" id="lib-select-toolbar" style="display:none">
            <span class="lib-select-count" id="lib-select-count">0 selected</span>
            <button class="btn-primary" id="lib-select-delete" style="flex:0 0 auto">🗑 Delete Selected</button>
            <button class="btn-ghost" id="lib-select-cancel" style="flex:0 0 auto">Cancel</button>
          </div>
          <div class="lib-grid" id="lib-grid">
            <div class="empty">
              <div class="empty-icon">⋯</div>
              <h2>Loading gallery…</h2>
            </div>
          </div>
        </div><!-- /tab-my_gallery -->

        <div class="tab-content" id="tab-art_gallery">
          <div class="lib-toolbar">
            <h3 style="margin:0;flex:1 1 auto">🧩 Art Gallery</h3>
          </div>
          <div class="feedback" id="art-fb"></div>
          <div class="lib-breadcrumb" id="art-breadcrumb" style="display:none">
            <button id="art-back-btn">← Collections</button>
            <span class="lib-breadcrumb-title" id="art-breadcrumb-title"></span>
          </div>
          <div class="lib-grid" id="art-grid">
            <div class="empty">
              <div class="empty-icon">⋯</div>
              <h2>Loading collections…</h2>
            </div>
          </div>
        </div><!-- /tab-art_gallery -->


        <div class="tab-content" id="tab-widgets">
          <div class="lib-toolbar">
            <h3 style="margin:0;flex:1 1 auto">⚙ Widgets & Schedules</h3>
            <div class="lib-toolbar-actions">
              <button class="btn-primary" id="create-widget-btn" style="flex:0 0 auto">+ Create New Widget</button>
              <button class="btn-ghost" id="compose-message-btn" style="flex:0 0 auto">✉ Compose Message</button>
            </div>
          </div>
          <p style="font-size:12px;color:var(--secondary-text-color);margin:0 0 16px">
            Configure dynamic content generators (Newspaper, Agenda, Quotes) and manage active frame schedules.
          </p>
          <div class="feedback" id="xotd-fb"></div>

          <!-- Section 1: Active Schedules & Frame Deployments -->
          <div class="addons-section" style="margin-bottom:24px">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px">
              <h2 class="addons-section-title" style="margin:0">🟢 Active Schedules & Frame Deployments</h2>
              <button class="btn-ghost" id="open-calendar-from-widgets-btn" style="flex:0 0 auto">📅 Calendar View</button>
            </div>
            <div id="active-schedules-list" class="schedule-list" style="display:flex;flex-direction:column;gap:8px">
              <div class="empty" style="padding:16px;text-align:center">
                <div class="empty-icon">⏰</div>
                <h2 style="font-size:14px;margin:4px 0">Loading active schedules…</h2>
              </div>
            </div>
          </div>

          <!-- Section 2: My Saved Widgets Library -->
          <div class="addons-section">
            <h2 class="addons-section-title" style="margin:0 0 12px">📦 My Saved Widgets</h2>
            <div class="lib-grid skill-grid" id="xotd-grid">
              <div class="empty">
                <div class="empty-icon">⋯</div>
                <h2>Loading widgets…</h2>
              </div>
            </div>
          </div>
        </div><!-- /tab-widgets -->

        <div class="tab-content" id="tab-expansion_packs">
          <div class="lib-toolbar">
            <h3 style="margin:0;flex:1 1 auto">📦 Expansion Packs</h3>
          </div>
          <p style="font-size:12px;color:var(--secondary-text-color);margin:0 0 14px">
            Curated art collections and dynamic widgets (newspaper, agenda, quotes, feeds) for your frames.
          </p>
          <div class="feedback" id="pack-fb"></div>

          <div id="addons-root-view">
            <div class="addons-section" id="addons-featured-section" style="display:none">
              <h2 class="addons-section-title">Featured</h2>
              <div class="lib-grid" id="gallery-featured-grid"></div>
            </div>

            <div class="addons-section" style="margin-top:24px">
              <h2 class="addons-section-title">Featured widgets</h2>
              <div class="lib-grid" id="addons-featured-widgets-grid"></div>
            </div>
            
            <div class="addons-section" style="margin-top:24px">
              <h2 class="addons-section-title">Explore Add-ons</h2>
              <div class="addons-hub-grid">
                <div class="card addons-hub-tile" id="hub-tile-art">
                  <div class="addons-hub-tile-icon">🎨</div>
                  <div class="addons-hub-tile-content">
                    <div class="addons-hub-tile-title">Curated Art</div>
                    <div class="addons-hub-tile-desc">Masterpieces, historic catalogs, and seasonal collections. Browse by category or search.</div>
                  </div>
                </div>
                <div class="card addons-hub-tile" id="hub-tile-widgets">
                  <div class="addons-hub-tile-icon">⚙️</div>
                  <div class="addons-hub-tile-content">
                    <div class="addons-hub-tile-title">All widgets</div>
                    <div class="addons-hub-tile-desc">Daily newspaper, agenda, jokes, quotes, scripture, word of the day, and image feeds.</div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div id="addons-art-view" style="display:none">
            <div class="addons-crumb" id="addons-art-crumb" style="display:flex;margin-bottom:12px">
              <button class="btn-ghost" id="addons-art-back-btn">← Expansion Packs</button>
              <span class="addons-crumb-label">Curated Art</span>
            </div>
            
            <div class="modal-row" style="margin:0 0 16px;max-width:420px">
              <input type="search" id="gallery-search" placeholder="Search collections…"
                     style="width:100%" autocomplete="off">
            </div>
            
            <div class="addons-crumb" id="addons-crumb" style="margin-top:10px"></div>
            <div class="lib-grid" id="pack-grid" style="margin-bottom:24px">
              <div class="empty">
                <div class="empty-icon">⋯</div>
                <h2>Loading gallery…</h2>
              </div>
            </div>
          </div>

          <div id="addons-widgets-view" style="display:none">
            <div class="addons-crumb" id="addons-widgets-crumb" style="display:flex;margin-bottom:16px">
              <button class="btn-ghost" id="addons-widgets-back-btn">← Expansion Packs</button>
              <span class="addons-crumb-label">Widgets</span>
            </div>
            <div class="xotd-mode-grid" id="xotd-mode-grid"></div>
          </div>
        </div><!-- /tab-expansion_packs -->

        <!-- Modals live outside the tab-content divs -- they're position:fixed
             overlays, so a tab switch (which sets display:none on an ancestor)
             must never be able to hide one while it's open. -->
        <div class="modal-overlay" id="wall-wallpaper-picker-overlay">
          <div class="modal-box" style="max-width:520px">
            <h3>Choose Wallpaper Image</h3>
            <div class="modal-row">
              <label for="wall-wallpaper-picker-album">Album</label>
              <select id="wall-wallpaper-picker-album"><option value="">All Photos</option></select>
            </div>
            <div class="feedback" id="wall-wallpaper-picker-fb"></div>
            <div class="image-picker-grid" id="wall-wallpaper-picker-grid"></div>
            <div class="modal-actions">
              <button class="btn-ghost" id="wall-wallpaper-picker-cancel">Cancel</button>
            </div>
          </div>
        </div>

        <div class="modal-overlay" id="upload-modal-overlay">
          <div class="modal-box">
            <h3>Upload to Library</h3>
            <div class="modal-row">
              <label>Photos</label>
              <!-- accept is deliberately just "image/*": the HA companion
                   apps' WebView file choosers are unreliable with
                   comma-separated multi-MIME accept lists (files select but
                   never attach), and image/* covers every type anyway. -->
              <input type="file" id="upload-modal-files" multiple accept="image/*">
              <div class="modal-file-summary" id="upload-modal-file-summary">No files selected</div>
            </div>
            <div class="modal-row">
              <label>Album</label>
              <select id="upload-modal-album"></select>
            </div>
            <div class="modal-row" id="upload-modal-new-album-row" style="display:none">
              <label>New album name</label>
              <input type="text" id="upload-modal-new-album" placeholder="e.g. Vacation 2026">
            </div>
            <div class="feedback" id="upload-modal-fb"></div>
            <div class="modal-actions">
              <button class="btn-primary" id="upload-modal-submit">⬆ Upload</button>
              <button class="btn-ghost" id="upload-modal-cancel">Cancel</button>
            </div>
            <!-- Deploy-verification breadcrumb: mobile WebViews have no
                 devtools console, so surface the running JS version where a
                 phone user can actually see it. -->
            <div class="modal-file-summary">panel v${PANEL_VERSION}</div>
          </div>
        </div>

        <div class="modal-overlay" id="album-picker-overlay">
          <div class="modal-box">
            <h3>Add to Album</h3>
            <div class="album-checklist" id="album-picker-list"></div>
            <div class="modal-row">
              <label>New album name</label>
              <input type="text" id="album-picker-new-name" placeholder="e.g. Vacation 2026">
            </div>
            <div class="feedback" id="album-picker-fb"></div>
            <div class="modal-actions">
              <button class="btn-primary" id="album-picker-save">Save</button>
              <button class="btn-ghost" id="album-picker-cancel">Cancel</button>
            </div>
          </div>
        </div>

        <div class="modal-overlay" id="voice-picker-overlay">
          <div class="modal-box" style="max-width:400px">
            <h3>Set Voice Name</h3>
            <div class="modal-row">
              <label>Voice name (spoken name)</label>
              <input type="text" id="voice-picker-name" placeholder="e.g. my profile pic">
              <div style="font-size:11px;color:#6b7280;margin-top:4px">
                Use this name in voice commands like: <br>
                <em>"send [voice name] to [frame]"</em> or <em>"show [voice name]"</em>.
              </div>
            </div>
            <div class="feedback" id="voice-picker-fb"></div>
            <div class="modal-actions">
              <button class="btn-primary" id="voice-picker-save">Save</button>
              <button class="btn-ghost" id="voice-picker-cancel">Cancel</button>
            </div>
          </div>
        </div>

        <div class="modal-overlay" id="tags-picker-overlay">
          <div class="modal-box" style="max-width:400px">
            <h3>🏷 Edit Tags</h3>
            <div class="modal-row">
              <label>Tags (comma-separated)</label>
              <input type="text" id="tags-picker-input" placeholder="e.g. Alyssa, Kids, beach">
              <div style="font-size:11px;color:#6b7280;margin-top:4px">
                Enter tags separated by commas. These group photos by subject or name.<br>
                Use in voice commands: <em>"put a picture of [tag name] on [frame name]"</em>.
              </div>
            </div>
            <div class="feedback" id="tags-picker-fb"></div>
            <div class="modal-actions">
              <button class="btn-primary" id="tags-picker-save">Save</button>
              <button class="btn-ghost" id="tags-picker-cancel">Cancel</button>
            </div>
          </div>
        </div>

        <div class="modal-overlay" id="album-create-overlay">
          <div class="modal-box" style="max-width:520px">
            <h3>Create Album</h3>
            <div class="modal-row">
              <label>Album name</label>
              <input type="text" id="album-create-name" placeholder="e.g. Vacation 2026">
            </div>
            <div class="modal-row">
              <label>Select photos</label>
              <div class="image-picker-grid" id="album-create-images"></div>
            </div>
            <div class="feedback" id="album-create-fb"></div>
            <div class="modal-actions">
              <button class="btn-primary" id="album-create-save">Create Album</button>
              <button class="btn-ghost" id="album-create-cancel">Cancel</button>
            </div>
          </div>
        </div>

        <!-- First-run onboarding: a 6-step tour (Welcome / Frames / Walls /
             Scenes / Library & Storage / Done) that opens for admins until
             someone completes or skips it -- the flag is server-side
             (/api/digital_frames/onboarding), so one dismissal retires it for the
             whole install. Step 2 embeds the real Add-Frame flow (which
             stacks above at the standard modal z-index) and step 5 mounts
             the real storage-backend picker inline. -->
        <div class="ob-overlay" id="onboarding-overlay">
          <div class="ob-card">
            <div class="ob-progress"><div id="onboarding-progress"></div></div>
            <div class="ob-header">
              <div class="ob-dots" id="onboarding-dots"></div>
              <button class="ob-skip" id="onboarding-skip">Skip →</button>
            </div>
            <div id="onboarding-body"></div>
          </div>
        </div>



        <!-- Settings: the library storage-backend picker (Local / Google
             Drive / Dropbox), relocated from the old Library tab. The
             #backend-config contents are rendered by _renderBackendConfig,
             exactly as before -- only the markup's home moved. -->
        <!-- Widget Type Selector Modal: launched from "+ Create New Widget" button -->
        <div class="modal-overlay" id="widget-type-modal-overlay">
          <div class="modal-box" style="max-width:600px">
            <div class="modal-row" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
              <h3 style="margin:0;font-size:18px">Select Widget Type</h3>
              <button type="button" class="btn-ghost" id="widget-type-modal-close" style="padding:4px 8px;font-size:16px">✕</button>
            </div>
            <p style="font-size:12px;color:var(--secondary-text-color);margin:0 0 16px">
              Choose a widget generator type to configure and save as a custom preset.
            </p>
            <div class="xotd-mode-grid" id="xotd-mode-grid-widgets-modal"></div>
          </div>
        </div>

        <div class="modal-overlay" id="settings-modal-overlay">
          <div class="modal-box">
            <h3>⚙ Settings</h3>
            <div class="modal-row">
              <label for="backend-select">Photo storage</label>
              <select id="backend-select">
                <option value="local">Local (this Home Assistant)</option>
                <option value="google_drive">Google Drive</option>
                <option value="dropbox">Dropbox</option>
              </select>
            </div>
            <div class="backend-config" id="backend-config"></div>
            <div class="modal-row" style="display:flex; align-items:center; gap:8px; margin-top:16px">
              <input type="checkbox" id="ai-tagging-checkbox" />
              <label for="ai-tagging-checkbox" style="display:inline; margin:0; cursor:pointer">Auto-tag uploaded photos using AI</label>
            </div>
            <div class="settings-update-block" id="settings-update-block" style="margin-top:20px;padding-top:16px;border-top:1px solid var(--divider-color, #e0e0e0)">
              <div style="font-weight:600;margin-bottom:8px">Integration updates</div>
              <div id="settings-update-status" style="font-size:0.9em;opacity:0.85;margin-bottom:10px">Checking…</div>
              <div class="modal-actions" style="justify-content:flex-start;gap:8px;flex-wrap:wrap;margin:0">
                <button class="btn-ghost" id="settings-update-check" type="button">Check for updates</button>
                <button class="btn-primary" id="settings-update-install" type="button" style="display:none">Install update</button>
                <button class="btn-ghost" id="settings-update-restart" type="button" style="display:none">Restart Home Assistant</button>
              </div>
            </div>
            <div class="feedback" id="settings-fb"></div>
            <div class="modal-actions">
              <button class="btn-ghost" id="settings-modal-close">Close</button>
            </div>
          </div>
        </div>

        <!-- The schedule dialog (one shared component): pre-filled with an
             action when opened from the wall's Schedule… button or the
             per-tile picker; offers its own scene/image pickers when opened
             bare from the calendar popup's "＋ New event". Three "when"
             modes; "In…" is pure UI sugar that computes now+duration and
             creates the same once record as "On a date". -->
        <div class="modal-overlay" id="schedule-dialog-overlay">
          <div class="modal-box" style="max-width:560px">
            <h3 id="schedule-dialog-title">🗓 Schedule</h3>
            <div class="modal-row">
              <label>Name</label>
              <input type="text" id="schedule-name" placeholder="e.g. Fall opening day">
            </div>
            <div class="modal-row" id="schedule-action-summary-row" style="display:none">
              <label>What to send</label>
              <div class="schedule-action-summary" id="schedule-action-summary"></div>
            </div>
            <div id="schedule-action-picker" style="display:none">
              <div class="modal-row">
                <label>What to send</label>
                <div class="seg-control" id="schedule-action-seg">
                  <button data-kind="scene" class="active">A scene</button>
                  <button data-kind="image">One image</button>
                </div>
              </div>
              <div class="modal-row" id="schedule-action-scene-row">
                <label for="schedule-action-scene">Scene</label>
                <select id="schedule-action-scene"></select>
              </div>
              <div id="schedule-action-image-rows" style="display:none">
                <div class="modal-row">
                  <label for="schedule-action-frame">Frame</label>
                  <select id="schedule-action-frame"></select>
                </div>
                <div class="modal-row">
                  <label for="schedule-action-album">Album</label>
                  <select id="schedule-action-album"></select>
                </div>
                <div class="modal-row">
                  <label>Image</label>
                  <div class="image-picker-grid" id="schedule-action-images"></div>
                </div>
              </div>
            </div>
            <div class="modal-row">
              <label>When</label>
              <div class="seg-control" id="schedule-when-seg">
                <button data-mode="date" class="active">On a date</button>
                <button data-mode="in">In…</button>
                <button data-mode="repeat">Repeat</button>
              </div>
            </div>
            <div class="modal-row" id="schedule-when-date">
              <label for="schedule-once-at">Date &amp; time</label>
              <input type="datetime-local" id="schedule-once-at">
            </div>
            <div class="modal-row" id="schedule-when-in" style="display:none">
              <label for="schedule-in-amount">From now</label>
              <div class="schedule-in-row">
                <input type="number" id="schedule-in-amount" min="1" step="1" value="1">
                <select id="schedule-in-unit">
                  <option value="minutes">minutes</option>
                  <option value="hours" selected>hours</option>
                  <option value="days">days</option>
                </select>
              </div>
            </div>
            <div id="schedule-when-repeat" style="display:none">
              <div class="modal-row">
                <label for="schedule-repeat-freq">Every</label>
                <select id="schedule-repeat-freq">
                  <option value="daily">Day</option>
                  <option value="weekly">Week</option>
                  <option value="monthly">Month</option>
                </select>
              </div>
              <div class="modal-row" id="schedule-repeat-days-row" style="display:none">
                <label>On days</label>
                <div class="weekday-toggle" id="schedule-repeat-days"></div>
              </div>
              <div class="modal-row" id="schedule-repeat-dom-row" style="display:none">
                <label for="schedule-repeat-dom">On day</label>
                <select id="schedule-repeat-dom"></select>
              </div>
              <div class="modal-row">
                <label for="schedule-repeat-time">At</label>
                <input type="time" id="schedule-repeat-time" value="08:00">
              </div>
              <div class="schedule-slideshow-hint">
                Want the frame to change more than once a day? That's a
                <strong>Slideshow</strong> (coming soon).
              </div>
            </div>
            <div class="feedback" id="schedule-dialog-fb"></div>
            <div class="modal-actions">
              <button class="btn-primary" id="schedule-dialog-save">🗓 Schedule</button>
              <button class="btn-ghost" id="schedule-dialog-cancel">Cancel</button>
            </div>
          </div>
        </div>

        <!-- The scheduled-events popup behind the shelf's desk calendar: a
             month grid with chips on days that have one-shots or recurring
             occurrences (recurrence rendered client-side from the records),
             a per-day event list with enable/edit/delete, and "＋ New
             event". Sits below the schedule dialog's z-index so editing an
             event stacks the dialog above it. -->
        <div class="modal-overlay" id="schedule-calendar-overlay" style="z-index:900">
          <div class="modal-box" style="max-width:760px;max-height:90vh;overflow-y:auto">
            <div class="lib-toolbar">
              <h3 style="margin:0;flex:1 1 auto">📅 Scheduled Events</h3>
              <div class="lib-toolbar-actions">
                <button class="btn-primary" id="schedule-new-btn" style="flex:0 0 auto">＋ New event</button>
                <button class="btn-ghost" id="schedule-calendar-close" style="flex:0 0 auto">✕ Close</button>
              </div>
            </div>
            <div class="feedback" id="schedule-calendar-fb"></div>
            <div class="cal-nav">
              <button class="btn-ghost" id="cal-prev" title="Previous month">‹</button>
              <div class="cal-title" id="cal-title"></div>
              <button class="btn-ghost" id="cal-next" title="Next month">›</button>
            </div>
            <div class="cal-grid" id="cal-grid"></div>
            <div class="cal-day-list" id="cal-day-list"></div>
          </div>
        </div>

        <!-- Embedded config/options flow: a generic renderer for HA's
             data_entry_flow steps (add frame, reconfigure), so device
             management never has to leave the panel. Body content is
             rebuilt per step by _renderFlowStep. -->
        <div class="modal-overlay" id="flow-modal-overlay">
          <div class="modal-box">
            <h3 id="flow-modal-title">Add Frame</h3>
            <div id="flow-modal-body"></div>
            <div class="feedback" id="flow-modal-fb"></div>
            <div class="modal-actions">
              <button class="btn-primary" id="flow-modal-submit">Next</button>
              <button class="btn-ghost" id="flow-modal-cancel">Cancel</button>
            </div>
          </div>
        </div>

        <!-- Per-frame management: rename / reconfigure / remove without
             leaving the panel. Rename writes entry.title directly via the
             config_entries/update WS command (never the options flow's
             broken name field); Configure drives DigitalFramesOptionsFlow through
             the flow modal above. -->
        <div class="modal-overlay" id="frame-settings-overlay">
          <div class="modal-box" style="max-width:440px">
            <h3 id="frame-settings-title">Frame Information</h3>
            <div class="modal-row">
              <label>Name</label>
              <input type="text" id="frame-settings-name">
            </div>
            <div class="modal-row" style="align-items:center">
              <label>IP Address</label>
              <div style="display:flex;align-items:center;gap:8px">
                <span id="frame-info-ip" style="color:var(--secondary-text-color)"></span>
                <a id="frame-ui-link" class="frame-ui-link-btn" href="#" target="_blank" title="Go to frame UI" style="display:none">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>
                    <polyline points="15 3 21 3 21 9"/>
                    <line x1="10" y1="14" x2="21" y2="3"/>
                  </svg>
                </a>
              </div>
            </div>
            <div class="modal-row" style="align-items:center">
              <label>Orientation</label>
              <div style="display:flex;align-items:center;justify-content:space-between">
                <span id="frame-info-orientation" style="color:var(--secondary-text-color)"></span>
                <div style="display:flex;align-items:center;gap:12px;flex-shrink:0">
                  <button class="orientation-icon-btn" id="frame-info-poll" title="Rediscover orientation now">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 2v6h-6"/><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M3 22v-6h6"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/></svg>
                  </button>
                  <div class="orientation-toggle" id="frame-info-orientation-btns" style="display:none">
                    <button class="orientation-icon-btn" id="frame-info-portrait" title="Lock Portrait">
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><rect x="6" y="2" width="12" height="20" rx="2"/></svg>
                    </button>
                    <button class="orientation-icon-btn" id="frame-info-landscape" title="Lock Landscape">
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="6" width="20" height="12" rx="2"/></svg>
                    </button>
                  </div>
                </div>
              </div>
            </div>
            <div class="modal-row">
              <label>Battery</label>
              <span id="frame-info-battery" style="color:var(--secondary-text-color)"></span>
            </div>
            <div class="modal-row" id="frame-info-keep-awake-row" style="display:none">
              <label>Keep Awake (Actual)</label>
              <span id="frame-info-keep-awake" style="color:var(--secondary-text-color)"></span>
            </div>
            <div class="modal-row" id="frame-info-on-deck-row" style="display:none">
              <label>On deck</label>
              <span id="frame-info-on-deck" style="color:var(--secondary-text-color)"></span>
            </div>
            <div class="modal-row" id="frame-info-wake-row" style="display:none">
              <label>Next wake</label>
              <span id="frame-info-wake" style="color:var(--secondary-text-color)"></span>
            </div>
            <div class="feedback" id="frame-settings-fb"></div>
            <div class="modal-actions" style="flex-wrap:wrap">
              <button class="btn-ghost" id="frame-settings-resend" type="button" title="Send this frame's current image to it again">↻ Resend to frame</button>
              <button class="btn-primary" id="frame-settings-save">Save Changes</button>
              <button class="btn-ghost" id="frame-settings-close">Close</button>
            </div>
          </div>
        </div>

        <!-- Hidden packer A/B test: only ever opened via /fraimic?packtest
             (see _init). Sends one image to two frames, one per packing
             method, bypassing the .bin cache -- for verifying the fast
             packer renders identically on real hardware. -->
        <div class="modal-overlay" id="packtest-overlay">
          <div class="modal-box" style="max-width:520px">
            <h3>🧪 Packer A/B Test</h3>
            <p class="muted" style="margin:0 0 12px">
              Sends one image to two frames — Frame A with the <strong>legacy</strong>
              packer, Frame B with the <strong>fast</strong> packer — bypassing the
              .bin cache so both really convert. The two panels should come out
              pixel-identical, including the dither pattern.
            </p>
            <div class="modal-row">
              <label for="packtest-album">Album</label>
              <select id="packtest-album"></select>
            </div>
            <div class="modal-row">
              <label>Pick one image</label>
              <div class="image-picker-grid" id="packtest-images"></div>
            </div>
            <div class="modal-row">
              <label for="packtest-frame-a">Frame A — legacy packer</label>
              <select id="packtest-frame-a"></select>
            </div>
            <div class="modal-row">
              <label for="packtest-frame-b">Frame B — fast packer</label>
              <select id="packtest-frame-b"></select>
            </div>
            <div class="modal-file-summary" id="packtest-log" style="white-space:pre-line"></div>
            <div class="feedback" id="packtest-fb"></div>
            <div class="modal-actions">
              <button class="btn-primary" id="packtest-go">▶ Go</button>
              <button class="btn-ghost" id="packtest-close">Close</button>
            </div>
          </div>
        </div>

        <!-- Not a centered modal-overlay like the others on purpose: this
             picker opens while positioning images on the wall canvas behind
             it, so it's a draggable floating panel (see _wireWallImagePicker)
             with no darkening backdrop, letting the wall stay visible and
             clickable around it. -->
        <div class="wall-picker-overlay" id="wall-image-picker-overlay">
          <div class="wall-picker-box" id="wall-image-picker-box">
            <div class="wall-picker-header" id="wall-image-picker-header">
              <h3>Choose an Image</h3>
              <div class="orientation-toggle" id="wall-image-picker-orientation">
                <button class="orientation-icon-btn" id="wall-image-picker-portrait" title="Portrait">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><rect x="6" y="2" width="12" height="20" rx="2"/></svg>
                </button>
                <button class="orientation-icon-btn" id="wall-image-picker-landscape" title="Landscape">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="6" width="20" height="12" rx="2"/></svg>
                </button>
              </div>
              <button class="btn-ghost" id="wall-image-picker-cancel" style="flex:0 0 auto;padding:4px 10px">✕</button>
            </div>
            <div class="wall-picker-body">
              <div class="modal-row">
                <label for="wall-image-picker-album">Album</label>
                <select id="wall-image-picker-album"></select>
              </div>
              <div class="wall-lock-hint" id="wall-image-picker-lock-hint" style="display:none"></div>
              <!-- Nothing transmits to the physical frame until the Send
                   button: clicking a thumbnail (or choosing a file) only
                   selects/stages. Sending is always its own deliberate
                   click. -->
              <div class="modal-row" style="display:flex;flex-direction:row;gap:8px;flex-wrap:wrap">
                <button class="btn-primary" id="wall-picker-send-btn" style="flex:1 1 100%" disabled>▶ Send</button>
                <!-- Schedule needs a library image_id, so a staged upload
                     file (never uploaded until Send) can't be scheduled. -->
                <button class="btn-ghost" id="wall-picker-schedule-btn" style="flex:1 1 auto" disabled>🗓 Schedule…</button>
                <!-- Single-MIME accept on purpose: companion-app WebView
                     file choosers are unreliable with multi-MIME lists. -->
                <button class="btn-ghost" id="wall-picker-upload-btn" style="flex:1 1 auto">⬆ Upload a photo…</button>
                <input type="file" id="wall-picker-upload-input" accept="image/*" style="display:none">
                <!-- Crop targets the staged library pick, or failing that
                     whatever library image is on the frame now -- uploads
                     and skills have no library original to re-crop. -->
                <button class="btn-ghost" id="wall-picker-crop-btn" style="flex:1 1 auto" disabled>✂ Adjust Crop</button>
                <button class="btn-ghost" id="wall-image-picker-clear" style="flex:1 1 auto">✕ Remove Image</button>
              </div>
              <div class="image-picker-grid" id="wall-image-picker-grid"></div>
              <div class="feedback" id="wall-image-picker-fb"></div>
            </div>
          </div>
        </div>

        <div class="editor-overlay" id="editor-overlay">
          <div class="editor-header">
            <button class="editor-back" id="editor-back" title="Cancel">←</button>
            <div class="editor-title" id="editor-title"></div>
          </div>
          <div class="editor-stage" id="editor-stage">
            <img id="editor-img" alt="">
            <div class="crop-box" id="editor-cropbox">
              <div class="crop-handle tl" data-handle="tl"></div>
              <div class="crop-handle tr" data-handle="tr"></div>
              <div class="crop-handle bl" data-handle="bl"></div>
              <div class="crop-handle br" data-handle="br"></div>
            </div>
          </div>
          <div class="editor-controls">
            <div class="editor-row" id="editor-frame-row">
              <span class="editor-label">Target</span>
              <select id="editor-frame-select"></select>
            </div>
            <div class="editor-row" id="editor-compat-row">
              <span class="editor-label">Screen Compatibility</span>
              <select id="editor-compat-select">
                <option value="unlocked">🌐 Any Screen</option>
                <option value="portrait">📱 Portrait Only</option>
                <option value="landscape">🖥️ Landscape Only</option>
              </select>
            </div>
            <div class="editor-row">
              <span class="editor-hint" id="editor-frame-hint"></span>
            </div>
            <div class="editor-actions">
              <button class="btn-primary" id="editor-save-crop">💾 Save Crop</button>
              <button class="btn-primary" id="editor-send">⬆ Send to Canvas</button>
              <button class="btn-ghost" id="editor-add-album">＋ Add to Album</button>
              <button class="btn-ghost" id="editor-voice-name">🗣 Voice Name</button>
              <button class="btn-ghost" id="editor-tags">🏷 Tags</button>
              <button class="btn-ghost" id="editor-reset">↺ Reset crop</button>
              <button class="btn-ghost editor-danger" id="editor-delete">🗑 Delete</button>
              <button class="btn-ghost" id="editor-cancel">Cancel</button>
            </div>
            <div class="feedback" id="editor-fb"></div>
          </div>
        </div>

        <div class="editor-overlay" id="pack-preview-overlay">
          <div class="editor-header">
            <button class="editor-back" id="pack-preview-close" title="Close">←</button>
            <div class="editor-title" id="pack-preview-title"></div>
            <div class="pack-preview-counter" id="pack-preview-counter"></div>
          </div>
          <div class="editor-stage" id="pack-preview-stage">
            <button class="pack-preview-nav pack-preview-prev" id="pack-preview-prev" title="Previous image">‹</button>
            <img id="pack-preview-img" alt="" onerror="if (this.src.includes('ha-digital-frames-expansion-packs')) this.src = this.src.replace('ha-digital-frames-expansion-packs', 'frame-addons')">
            <button class="pack-preview-nav pack-preview-next" id="pack-preview-next" title="Next image">›</button>
          </div>
          <div class="pack-preview-caption" id="pack-preview-caption"></div>
        </div>

        <div class="modal-overlay" id="xotd-modal-overlay">
          <div class="modal-box" style="max-width:520px">
            <h3 id="xotd-modal-title">New live content</h3>
            <div id="xotd-modal-fields"></div>
            <div class="feedback" id="xotd-modal-fb"></div>
            <div class="modal-actions">
              <button class="btn-primary" id="xotd-modal-submit">Create</button>
              <button class="btn-ghost" id="xotd-modal-cancel">Cancel</button>
            </div>
          </div>
        </div>

        <div class="modal-overlay" id="message-modal-overlay">
          <div class="modal-box" style="max-width:520px">
            <h3>Compose message</h3>
            <div class="modal-row">
              <label>Message</label>
              <textarea id="message-text-input" rows="3" placeholder="Type your message…"></textarea>
            </div>
            <div class="modal-row">
              <label>Style</label>
              <select id="message-style-select">
                <option value="plain">Plain</option>
                <option value="ad_50s">1950s Diner Ad</option>
                <option value="movie_poster">Movie Poster</option>
                <option value="neon_noir">Neon Sign</option>
                <option value="chalkboard">Cafe Chalkboard</option>
                <option value="gothic_gold">Gold Foil & Velvet</option>
                <option value="pop_art">60s Pop Art</option>
                <option value="nature_zen">Botanical Zen</option>
              </select>
            </div>
            <div class="modal-row">
              <label>Send to</label>
              <select id="message-target-type-select">
                <option value="frame">A single frame</option>
                <option value="scene">A scene</option>
                <option value="wall">A wall (banner)</option>
              </select>
            </div>
            <div class="modal-row" id="message-target-frame-row">
              <label>Frame</label>
              <select id="message-target-frame-select"></select>
            </div>
            <div class="modal-row" id="message-target-scene-row" style="display:none">
              <label>Scene</label>
              <select id="message-target-scene-select"></select>
            </div>
            <div class="modal-row" id="message-target-wall-row" style="display:none">
              <label>Wall</label>
              <select id="message-target-wall-select"></select>
            </div>
            <div class="modal-row">
              <label style="display:flex;align-items:center;gap:8px;font-weight:normal">
                <input type="checkbox" id="message-save-to-library-checkbox">
                Save to library
              </label>
              <p id="message-save-to-library-hint" style="font-size:11px;color:var(--secondary-text-color);margin:4px 0 0;display:none">
                Not available for a scene target — each frame in a scene
                independently re-renders the message, so there's no single
                image to save.
              </p>
            </div>
            <div class="feedback" id="message-modal-fb"></div>
            <div class="modal-actions">
              <button class="btn-primary" id="message-modal-submit">Send</button>
              <button class="btn-ghost" id="message-modal-cancel">Cancel</button>
            </div>
          </div>
        </div>

      `;
    }

    // -----------------------------------------------------------------------
    // Frame discovery via HA WebSocket APIs
    // -----------------------------------------------------------------------

    // Run one initial data load, retrying with backoff before believing a
    // failure. HA restarting / the websocket reconnecting / views not yet
    // registered all look like fetch failures for a few seconds -- without
    // retries the panel painted a fully-empty dashboard (no frames, no
    // library) indistinguishable from a truly empty install until a manual
    // refresh. Loaders signal failure by returning false or throwing.
    async _withInitRetry(name, loadFn) {
      const delays = this._initRetryDelays;
      for (let attempt = 0; ; attempt++) {
        let ok = false;
        try {
          ok = (await loadFn()) !== false;
        } catch (err) {
          console.warn(`[fraimic-panel] init load '${name}' failed:`, err);
        }
        if (this._disposed) return;
        if (ok) {
          this._initLoadErrors.delete(name);
          this._updateInitLoadNote();
          return;
        }
        if (attempt >= delays.length) {
          this._initLoadErrors.add(name);
          this._updateInitLoadNote();
          return;
        }
        this._initRetriesActive++;
        this._updateInitLoadNote();
        await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
        this._initRetriesActive--;
        if (this._disposed) return;
      }
    }

    // The dashboard's init-health note: "reconnecting" while any retry is
    // pending, a persistent warning when a load never recovered, hidden
    // when everything settled. Only ever clears its own text so it can't
    // stomp another feature's feedback in #wall-fb.
    _updateInitLoadNote() {
      const fb = this.shadowRoot.getElementById('wall-fb');
      if (!fb) return;
      const RECONNECTING = '⏳ Reconnecting to Home Assistant…';
      const INCOMPLETE = '⚠ Couldn\'t load everything from Home Assistant — what you see may be incomplete. Refresh to try again.';
      if (this._initRetriesActive > 0) {
        fb.className = 'feedback';
        fb.textContent = RECONNECTING;
        fb.style.display = 'block';
      } else if (this._initLoadErrors.size) {
        fb.className = 'feedback err';
        fb.textContent = INCOMPLETE;
        fb.style.display = 'block';
      } else if (fb.textContent === RECONNECTING || fb.textContent === INCOMPLETE) {
        fb.style.display = 'none';
      }
    }

    async _discoverFrames() {
      let healthy = true;
      try {
        const [entries, devices, entities] = await Promise.all([
          this._hass.callWS({ type: 'config_entries/get', domain: 'digital_frames' }),
          this._hass.callWS({ type: 'config/device_registry/list' }),
          this._hass.callWS({ type: 'config/entity_registry/list' }),
        ]);

        this._frames = entries.map(entry => {
          const device = devices.find(d =>
            d.config_entries && d.config_entries.includes(entry.entry_id)
          );
          // Send target entity: Fraimic frames use the battery sensor; Meural
          // has no battery and only exposes IP (+ firmware). Match
          // library_http DigitalFramesFramesView (battery_entity_id or ip).
          const batteryEntity = entities.find(e =>
            device && e.device_id === device.id &&
            (e.unique_id || '').endsWith('_battery')
          );
          const ipEntity = entities.find(e =>
            device && e.device_id === device.id &&
            (e.unique_id || '').endsWith('_ip')
          );
          const sendEntity = batteryEntity || ipEntity;
          const orientationEntity = entities.find(e =>
            device && e.device_id === device.id &&
            (e.unique_id || '').endsWith('_orientation')
          );
          return {
            title:    entry.title,
            entityId: sendEntity ? sendEntity.entity_id : null,
            orientationEntityId: orientationEntity ? orientationEntity.entity_id : null,
            deviceId: device ? device.id : null,
            entryId:  entry.entry_id,
          };
        }).filter(f => f.entityId); // only frames we can identify
      } catch (err) {
        console.error('[fraimic-panel] discovery failed:', err);
        this._frames = [];
        healthy = false;
      }

      // The WS APIs above never expose entry.data (it's redacted), so a frame's
      // configured resolution has to come from our own backend endpoint instead.
      // Used by the Library crop editor to filter "Send to" by matching size.
      try {
        const resp = await fetch('/api/digital_frames/frames', { headers: this._authHeaders() });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const result = await resp.json();
        const byEntry = {};
        for (const f of (result.frames || [])) byEntry[f.entry_id] = f;
        this._meuralCloud = result.meural_cloud || { linked: false };
        // Prefer server-side battery_entity_id (Meural → IP) over WS discovery
        // when present — avoids stale/missing entity links after reloads.
        for (const frame of this._frames) {
          const match = byEntry[frame.entryId];
          if (match) {
            if (match.battery_entity_id) frame.entityId = match.battery_entity_id;
            if (match.orientation_entity_id) {
              frame.orientationEntityId = match.orientation_entity_id;
            }
            frame.width    = match.width;
            frame.height   = match.height;
            frame.size     = match.size;
            frame.host     = match.host;
            frame.origin   = match.origin;
            frame.platform = match.platform;
            frame.driver   = match.driver;
            frame.meuralCloudLinked = !!match.meural_cloud_linked;
            frame.orientation  = match.orientation;
            frame.orientationLocked = !!match.orientation_locked;
            frame.deviceOrientation = match.device_orientation;
            frame.deviceRotation = match.device_rotation ?? null;
            frame.lastImageId  = match.last_image_id;
            frame.hasThumbnail = match.has_thumbnail;
            frame.canResend = match.can_resend;
            frame.queued = !!match.queued;
            frame.queuedImageId = match.queued_image_id || null;
            frame.queuedAt = match.queued_at || null;
            frame.keepAwakeActual = match.keep_awake_actual;
            frame.sleepMinutesActual = match.sleep_minutes_actual;
            frame.nextWake = match.next_wake || null;
            frame.wakeScheduleConflict = match.wake_schedule_conflict || null;
            frame.wakeScheduleNote = match.wake_schedule_note || null;
          }
        }
        // Also surface API-only frames WS missed (e.g. device config_entries gap).
        for (const f of (result.frames || [])) {
          if (this._frames.some((x) => x.entryId === f.entry_id)) continue;
          if (!f.battery_entity_id) continue;
          this._frames.push({
            title: f.title,
            entityId: f.battery_entity_id,
            orientationEntityId: f.orientation_entity_id || null,
            deviceId: null,
            entryId: f.entry_id,
            width: f.width,
            height: f.height,
            size: f.size,
            host: f.host,
            origin: f.origin,
            platform: f.platform,
            driver: f.driver,
            meuralCloudLinked: !!f.meural_cloud_linked,
            orientation: f.orientation,
            orientationLocked: !!f.orientation_locked,
            deviceOrientation: f.device_orientation,
            deviceRotation: f.device_rotation ?? null,
            lastImageId: f.last_image_id,
            hasThumbnail: f.has_thumbnail,
            canResend: f.can_resend,
            queued: !!f.queued,
            queuedImageId: f.queued_image_id || null,
            queuedAt: f.queued_at || null,
            keepAwakeActual: f.keep_awake_actual,
            sleepMinutesActual: f.sleep_minutes_actual,
            nextWake: f.next_wake || null,
            wakeScheduleConflict: f.wake_schedule_conflict || null,
            wakeScheduleNote: f.wake_schedule_note || null,
          });
        }
      } catch (err) {
        console.warn('[fraimic-panel] frame resolution lookup failed:', err);
        healthy = false;
      }
      return healthy;
    }

    _meuralFramesWithCloud() {
      return (this._frames || []).filter(
        (f) => (f.driver === 'meural' || f.origin === 'meural') && f.meuralCloudLinked
      );
    }

    async _pushAlbumToMeural(albumName) {
      const targets = this._meuralFramesWithCloud();
      const fb = this.shadowRoot.getElementById('lib-fb');
      if (!targets.length) {
        if (fb) {
          fb.className = 'feedback err';
          fb.textContent =
            'No Meural frame with a linked Netgear account. Open the frame’s Configure options and link Meural cloud first.';
          fb.style.display = 'block';
        }
        return;
      }
      let frame = targets[0];
      if (targets.length > 1) {
        const labels = targets.map((f, i) => `${i + 1}. ${f.title}`).join('\n');
        const pick = window.prompt(
          `Push album "${albumName}" to which Meural?\n${labels}\n\nEnter number:`,
          '1'
        );
        const idx = parseInt(pick, 10) - 1;
        if (!Number.isFinite(idx) || idx < 0 || idx >= targets.length) return;
        frame = targets[idx];
      } else if (
        !window.confirm(
          `Push album "${albumName}" to Meural "${frame.title}"?\n` +
            'Images will be uploaded to Meural cloud and the album will play with rotation.'
        )
      ) {
        return;
      }

      if (fb) {
        fb.className = 'feedback';
        fb.textContent = `Pushing "${albumName}" to Meural…`;
        fb.style.display = 'block';
      }
      try {
        const resp = await fetch('/api/digital_frames/meural/push_album', {
          method: 'POST',
          headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ entry_id: frame.entryId, album: albumName }),
        });
        const result = await resp.json().catch(() => ({}));
        if (fb) {
          if (resp.ok && result.success) {
            fb.className = 'feedback ok';
            fb.textContent =
              `Album live on ${frame.title} (${result.item_count || 0} images` +
              (result.gallery_name ? ` · ${result.gallery_name}` : '') +
              ').';
          } else {
            fb.className = 'feedback err';
            fb.textContent = `Meural album push failed: ${result.message || resp.statusText || resp.status}`;
          }
          fb.style.display = 'block';
        }
      } catch (err) {
        if (fb) {
          fb.className = 'feedback err';
          fb.textContent = `Meural album push error: ${err.message}`;
          fb.style.display = 'block';
        }
      }
    }

    // -----------------------------------------------------------------------
    // Render
    // -----------------------------------------------------------------------

    // Kept as a thin alias: many call sites (send-success refreshes, reload
    // timers, _revive, _refreshAfterEntryChange) historically refreshed the
    // Frames tab through this name -- they all now refresh the consolidated
    // dashboard.
    _renderFrames() {
      this._renderDashboard();
    }

    _renderDashboard() {
      this._renderDiscoveryBanner();
      this._renderWallsSubview();
    }

    // -----------------------------------------------------------------------
    // Status refresh
    // -----------------------------------------------------------------------

    _tickAllStatus() {
      for (const frame of this._frames) {
        this._tickStatus(frame);
      }
    }

    _tickStatus(frame) {
      // Attribute-hook based (not id) so one code path serves every place a
      // frame's status appears -- wall tile footers and mobile frame deck cards.
      const els = this.shadowRoot.querySelectorAll(
        `[data-status-entity="${frame.entityId}"], [data-deck-status-entity="${frame.entityId}"]`
      );
      if (!els.length) return;

      const state = this._hass.states[frame.entityId];
      let html;

      const isChargingByAttr = state && state.attributes && (state.attributes.charging === true || state.attributes.is_charging === true);
      let isCharging = isChargingByAttr;
      if (!isCharging && frame.entityId) {
        const chargingEntityId = frame.entityId.replace('_battery', '_charging');
        const chargingState = this._hass && this._hass.states[chargingEntityId];
        if (chargingState && (chargingState.state === 'on' || chargingState.state === 'true' || chargingState.state === 'True')) {
          isCharging = true;
        }
      }

      const pct = state ? parseFloat(state.state) : NaN;
      const hasBattery = state && state.attributes && (
        state.attributes.device_class === 'battery' ||
        state.attributes.unit_of_measurement === '%' ||
        (frame.entityId || '').includes('battery')
      );

      // online:false = last-known telemetry while asleep (not HA "unavailable").
      const attrs = (state && state.attributes) || {};
      const isOnline = !!(
        state
        && state.state !== 'unavailable'
        && state.state !== 'unknown'
        && attrs.online !== false
      );

      let bat = '';
      if (isCharging) {
        if (isNaN(pct) || pct === 0 || !hasBattery) {
          bat = `<span style="color:#4caf50;font-size:14px;margin-right:2px" title="Plugged in">🔌</span>`;
        } else {
          bat = `<span title="Charging">⚡</span>${pct >= 20 ? '🔋' : '🪫'}${pct}% `;
        }
      } else if (hasBattery && !isNaN(pct)) {
        const title = isOnline ? '' : ' title="Last known (frame asleep / offline)"';
        bat = `<span${title}>${pct >= 20 ? '🔋' : '🪫'}${pct}%</span> `;
      }

      if (isOnline || isCharging) {
        html = `${bat}<span class="dot-on">●</span>`;
      } else if (bat) {
        // Asleep with retained battery — not a bare red dot.
        html = `${bat}<span class="dot-off" title="Asleep / offline">●</span>`;
      } else {
        html = '<span class="dot-off" title="Asleep / offline">●</span>';
      }

      // hass is re-assigned on every state change of ANY entity in the
      // house -- skip the DOM write when this frame's status text is
      // unchanged, or the constant innerHTML churn janks whatever screen
      // is open.
      for (const el of els) {
        if (el._fraimicLastStatus === html) continue;
        el._fraimicLastStatus = html;
        el.innerHTML = html;
      }
    }

    // -----------------------------------------------------------------------
    // Embedded config/options flows: a generic renderer for HA's
    // data_entry_flow REST API, so adding/reconfiguring a frame never leaves
    // the panel. Drives both the config flow (add) and the options flow
    // (reconfigure) -- their wire formats are identical.
    // -----------------------------------------------------------------------

    _isAdmin() {
      // Every config-entry endpoint below is @require_admin server-side;
      // hide the affordances client-side so non-admins never see dead
      // buttons. No capability regression: those actions previously lived
      // behind HA Settings, which non-admins can't reach either.
      return !!(this._hass && this._hass.user && this._hass.user.is_admin);
    }

    async _loadFlowTranslations() {
      // The flow API returns raw field names/step ids; human strings live
      // in the frontend translation store. Fetched once, merged across the
      // config + options categories. Failure is non-fatal -- the renderer
      // falls back to built-in friendly labels (never snake_case keys).
      if (this._flowTranslations) return this._flowTranslations;
      const resources = {};
      for (const category of ['config', 'options']) {
        try {
          const resp = await this._hass.callWS({
            type: 'frontend/get_translations',
            language: (this._hass.language || 'en'),
            category,
            // Domain is digital_frames (post-rename); fraimic keys 404.
            integration: 'digital_frames',
          });
          Object.assign(resources, (resp && resp.resources) || {});
        } catch (err) {
          console.warn(`[fraimic-panel] flow translations (${category}) unavailable:`, err);
        }
      }
      this._flowTranslations = resources;
      return resources;
    }

    // Friendly labels when HA translations are missing (rename lag, offline
    // store, empty harness). Keys are schema field names from config_flow.
    _flowFieldLabelFallback(fieldName) {
      const labels = {
        scan_interval: 'HA status poll interval (seconds)',
        fast_poll_when_queued: 'Fast-poll frame while image is queued (every 30s)',
        frame_always_on: 'Always on',
        resolution: 'Frame Type',
        rotation_edge: 'Rotated hanging (which edge is up)',
        rotate_portrait_180: 'Flip Portrait Image',
        rotate_landscape_180: 'Flip Landscape Image',
        color_pipeline: 'Color pipeline',
        info_box_enabled: 'Info Box',
        info_box_position: 'Info Box Placement',
        info_box_style: 'Info Box Style',
        meural_email: 'Meural / Netgear email',
        meural_password: 'Meural / Netgear password',
        meural_unlink_cloud: 'Unlink Meural cloud account',
        host: 'IP address',
        name: 'Name',
        mac_address: 'Wi‑Fi MAC',
        mdc_pin: 'MDC PIN',
      };
      return labels[fieldName] || null;
    }

    _flowText(key, fallback, placeholders) {
      let text = (this._flowTranslations || {})[key];
      if (!text) {
        // Prefer a known friendly field label over a raw snake_case name.
        const fieldMatch = typeof key === 'string' && key.match(/\.data\.([^.]+)$/);
        if (fieldMatch) {
          const friendly = this._flowFieldLabelFallback(fieldMatch[1]);
          if (friendly) text = friendly;
        }
      }
      if (!text) return fallback;
      for (const [name, value] of Object.entries(placeholders || {})) {
        text = text.split(`{${name}}`).join(value);
      }
      return text;
    }

    async _flowRequest(method, url, body) {
      const resp = await fetch(url, {
        method,
        headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (!resp.ok) {
        const detail = await resp.json().catch(() => ({}));
        throw new Error(detail.message || detail.error || `HTTP ${resp.status}`);
      }
      // DELETE returns 200 with no meaningful body.
      return resp.json().catch(() => ({}));
    }

    _startConfigFlow() {
      return this._flowRequest('POST', '/api/config/config_entries/flow', {
        handler: 'digital_frames',
        show_advanced_options: false,
      });
    }

    _startOptionsFlow(entryId) {
      return this._flowRequest('POST', '/api/config/config_entries/options/flow', {
        handler: entryId,
        show_advanced_options: false,
      });
    }

    _flowGet(base, flowId)            { return this._flowRequest('GET',    `${base}/${flowId}`); }
    _flowSubmit(base, flowId, values) { return this._flowRequest('POST',   `${base}/${flowId}`, values); }
    _flowDelete(base, flowId)         { return this._flowRequest('DELETE', `${base}/${flowId}`); }

    _wireFlowModal() {
      const overlay = this.shadowRoot.getElementById('flow-modal-overlay');
      const submit  = this.shadowRoot.getElementById('flow-modal-submit');
      const cancel  = this.shadowRoot.getElementById('flow-modal-cancel');
      submit.addEventListener('click', () => this._submitFlowStep());
      cancel.addEventListener('click', () => this._closeFlowModal());
      overlay.addEventListener('click', (e) => {
        // Backdrop click closes like Cancel; clicks inside the box don't.
        if (e.target === overlay) this._closeFlowModal();
      });
    }

    // start: a promise for the flow's first step (from _startConfigFlow /
    // _startOptionsFlow / _flowGet on a discovered flow_id).
    // userInitiated: user-started flows are DELETEd on cancel; discovered
    // flows must stay pending so their banner/Discovered card survives.
    async _openFlowModal({ title, base, start, userInitiated, onDone, loadingText }) {
      const overlay = this.shadowRoot.getElementById('flow-modal-overlay');
      const body    = this.shadowRoot.getElementById('flow-modal-body');
      const fb      = this.shadowRoot.getElementById('flow-modal-fb');
      this.shadowRoot.getElementById('flow-modal-title').textContent = title;
      fb.style.display = 'none';
      body.innerHTML = `<div class="flow-loading">${this._esc(loadingText || 'Loading…')}</div>`;
      this._setFlowButtons({ submit: false, cancel: true });
      overlay.style.display = 'flex';

      this._flowModal = { base, flowId: null, userInitiated: !!userInitiated, onDone, step: null };

      const translationsP = this._loadFlowTranslations();
      let result;
      try {
        result = await start();
      } catch (err) {
        if (!this._flowModal) return;   // closed while loading
        body.innerHTML = '';
        this._showFlowError(`Couldn't start: ${err.message}`);
        return;
      }
      await translationsP;
      if (!this._flowModal) return;     // closed while loading
      this._renderFlowStep(result);
    }

    _closeFlowModal() {
      const modal = this._flowModal;
      this._flowModal = null;
      this._frameSettingsTarget = null;
      this.shadowRoot.getElementById('flow-modal-overlay').style.display = 'none';
      if (modal && modal.userInitiated && modal.flowId && !modal.finished) {
        // Abandon the half-completed flow server-side, or it lingers in
        // flow/progress forever. Never done for discovered flows.
        this._flowDelete(modal.base, modal.flowId).catch(() => {});
      }
      // Without a live flow subscription (older HA), this is the moment
      // discovered-flow state most plausibly changed -- refresh the banner.
      if (modal && !this._flowSubUnsub) this._refreshDiscoveredFlowsOnce();
    }

    _setFlowButtons({ submit, cancel, submitLabel, cancelLabel }) {
      const submitBtn = this.shadowRoot.getElementById('flow-modal-submit');
      const cancelBtn = this.shadowRoot.getElementById('flow-modal-cancel');
      submitBtn.style.display = submit ? '' : 'none';
      cancelBtn.style.display = cancel ? '' : 'none';
      submitBtn.disabled = false;
      cancelBtn.disabled = false;
      submitBtn.textContent = submitLabel || 'Next';
      cancelBtn.textContent = cancelLabel || 'Cancel';
    }

    _showFlowError(message) {
      const fb = this.shadowRoot.getElementById('flow-modal-fb');
      fb.className = 'feedback err';
      fb.textContent = message;
      fb.style.display = 'block';
    }

    _renderFlowStep(result) {
      const modal = this._flowModal;
      if (!modal) return;
      modal.flowId = result.flow_id || modal.flowId;
      modal.step = result;
      const body = this.shadowRoot.getElementById('flow-modal-body');
      const fb   = this.shadowRoot.getElementById('flow-modal-fb');
      fb.style.display = 'none';
      body.innerHTML = '';

      const category = modal.base.includes('/options/') ? 'options' : 'config';
      const keyBase  = `component.digital_frames.${category}`;

      if (result.type === 'create_entry') {
        modal.finished = true;
        this._closeFlowModal();
        if (modal.onDone) modal.onDone(result);
        return;
      }

      if (result.type === 'abort') {
        modal.finished = true;   // nothing left to cancel server-side
        const reason = this._flowText(
          `${keyBase}.abort.${result.reason}`,
          result.reason,
          result.description_placeholders,
        );
        body.innerHTML = `<p class="flow-desc">${this._esc(reason)}</p>`;
        this._setFlowButtons({ submit: false, cancel: true, cancelLabel: 'Close' });
        return;
      }

      const stepKey = `${keyBase}.step.${result.step_id}`;
      const title = this._flowText(`${stepKey}.title`, null, result.description_placeholders);
      if (title) this.shadowRoot.getElementById('flow-modal-title').textContent = title;
      const desc = this._flowText(`${stepKey}.description`, '', result.description_placeholders);
      if (desc) {
        const p = document.createElement('p');
        p.className = 'flow-desc';
        p.textContent = desc;
        body.appendChild(p);
      }

      // Menu step (driver chooser: Fraimic vs Meural) — options are buttons
      // that POST { next_step_id } like HA's frontend.
      if (result.type === 'menu') {
        const options = result.menu_options || [];
        const list = document.createElement('div');
        list.className = 'flow-menu';
        for (const opt of options) {
          const id = typeof opt === 'string' ? opt : (opt && opt.id) || String(opt);
          const label = this._flowText(
            `${stepKey}.menu_options.${id}`,
            id.replace(/_/g, ' '),
            result.description_placeholders,
          );
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn secondary flow-menu-btn';
          btn.dataset.nextStepId = id;
          btn.textContent = label;
          btn.addEventListener('click', () => {
            this._submitFlowStep({ next_step_id: id });
          });
          list.appendChild(btn);
        }
        body.appendChild(list);
        this._setFlowButtons({ submit: false, cancel: true });
        return;
      }

      if (result.type !== 'form') {
        body.innerHTML = `<p class="flow-desc">Unsupported step type "${this._esc(result.type)}" — use HA Settings for this one.</p>`;
        this._setFlowButtons({ submit: false, cancel: true, cancelLabel: 'Close' });
        return;
      }

      const errors = result.errors || {};
      if (category === 'options' && result.step_id === 'init') {
        const standardContainer = document.createElement('div');
        standardContainer.className = 'options-standard-fields';

        const advancedToggle = document.createElement('div');
        advancedToggle.className = 'options-advanced-toggle';
        advancedToggle.textContent = '▸ Advanced Settings';

        const advancedContainer = document.createElement('div');
        advancedContainer.className = 'options-advanced-fields';
        advancedContainer.style.display = 'none';

        advancedToggle.addEventListener('click', () => {
          if (advancedContainer.style.display === 'none') {
            advancedContainer.style.display = 'block';
            advancedToggle.textContent = '▾ Advanced Settings';
          } else {
            advancedContainer.style.display = 'none';
            advancedToggle.textContent = '▸ Advanced Settings';
          }
        });

        // Primary battery-frame control first; bury HA poll / hang orientation
        // under Advanced. frame_sleep_minutes must stay in standard fields so
        // users can set deep-sleep between pull cycles without digging.
        const standardOrder = [
          'frame_always_on',
          'frame_sleep_minutes',
          'resolution',
          'rotate_portrait_180',
          'rotate_landscape_180',
          'info_box_enabled',
          'info_box_position',
          'info_box_style',
        ];
        const advancedNames = new Set([
          'scan_interval',
          'fast_poll_when_queued',
          'rotation_edge',
        ]);
        const fields = [...(result.data_schema || [])];
        fields.sort((a, b) => {
          const ai = standardOrder.indexOf(a.name);
          const bi = standardOrder.indexOf(b.name);
          if (ai === -1 && bi === -1) return 0;
          if (ai === -1) return 1;
          if (bi === -1) return -1;
          return ai - bi;
        });
        for (const field of fields) {
          const fieldEl = this._buildFlowField(field, stepKey, errors[field.name]);
          if (advancedNames.has(field.name)) {
            advancedContainer.appendChild(fieldEl);
          } else {
            standardContainer.appendChild(fieldEl);
          }
        }

        body.appendChild(standardContainer);
        body.appendChild(advancedToggle);

        // Add Reconnect and Remove buttons inside advanced container
        const actionRow = document.createElement('div');
        actionRow.className = 'options-advanced-actions';

        const reconnectBtn = document.createElement('button');
        reconnectBtn.type = 'button';
        reconnectBtn.className = 'btn-ghost';
        reconnectBtn.textContent = 'Reconnect Frame';
        reconnectBtn.addEventListener('click', async (e) => {
          const frame = this._frameSettingsTarget;
          if (!frame) return;
          e.target.disabled = true;
          const oldText = e.target.textContent;
          e.target.textContent = 'Reconnecting…';
          try {
            const resp = await fetch('/api/digital_frames/frame/reload', {
              method: 'POST',
              headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
              body: JSON.stringify({ entry_id: frame.entryId }),
            });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            this._closeFlowModal();
            await this._refreshAfterEntryChange();
          } catch (err) {
            this._showFlowError(`Reconnect failed: ${err.message}`);
          } finally {
            e.target.disabled = false;
            e.target.textContent = oldText;
          }
        });

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'btn-ghost btn-danger';
        removeBtn.textContent = 'Remove from HA';
        removeBtn.style.marginLeft = '8px';
        removeBtn.addEventListener('click', async (e) => {
          const frame = this._frameSettingsTarget;
          if (!frame) return;
          if (!window.confirm(`Remove "${frame.title}" from Home Assistant? Its images and scenes stay in the library.`)) return;
          e.target.disabled = true;
          try {
            await this._flowRequest(
              'DELETE', `/api/config/config_entries/entry/${frame.entryId}`
            );
            this._closeFlowModal();
            await this._refreshAfterEntryChange();
          } catch (err) {
            this._showFlowError(`Remove failed: ${err.message}`);
          } finally {
            e.target.disabled = false;
          }
        });

        actionRow.appendChild(reconnectBtn);
        actionRow.appendChild(removeBtn);
        advancedContainer.appendChild(actionRow);

        body.appendChild(advancedContainer);
      } else {
        for (const field of (result.data_schema || [])) {
          body.appendChild(this._buildFlowField(field, stepKey, errors[field.name]));
        }
      }
      if (errors.base) {
        this._showFlowError(this._flowText(`${keyBase}.error.${errors.base}`, errors.base));
      }

      const isLast = result.last_step !== false;   // null/true → likely final
      this._setFlowButtons({ submit: true, cancel: true, submitLabel: isLast ? 'Submit' : 'Next' });
      const firstInput = body.querySelector('input[type="text"], input[type="number"]');
      if (firstInput) firstInput.focus();
    }

    _isOfficialFraimicFrame(frame) {
      if (!frame) return false;
      if (frame.driver && frame.driver !== 'fraimic') return false;
      // Prefer MAC-corrected origin from the frames API (community panels
      // sometimes store size "13.3" but are not official hardware).
      return frame.origin === 'official';
    }

    _attachFlowHelp(labelEl, row, helpText) {
      if (!helpText) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'flow-help-btn';
      btn.textContent = '?';
      btn.setAttribute('aria-label', 'Help');
      btn.setAttribute('aria-expanded', 'false');
      const pop = document.createElement('div');
      pop.className = 'flow-help-pop';
      pop.textContent = helpText;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const open = !pop.classList.contains('open');
        // Close other open help pops in this form.
        const body = this.shadowRoot.getElementById('flow-modal-body');
        if (body) {
          body.querySelectorAll('.flow-help-pop.open').forEach((el) => {
            if (el !== pop) el.classList.remove('open');
          });
          body.querySelectorAll('.flow-help-btn[aria-expanded="true"]').forEach((el) => {
            if (el !== btn) el.setAttribute('aria-expanded', 'false');
          });
        }
        pop.classList.toggle('open', open);
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
      labelEl.appendChild(btn);
      row.appendChild(pop);
    }

    _buildFlowField(field, stepKey, errorCode) {
      const row = document.createElement('div');
      row.className = 'modal-row';

      const label = document.createElement('label');
      const labelText = document.createElement('span');
      labelText.textContent = this._flowText(
        `${stepKey}.data.${field.name}`,
        this._flowFieldLabelFallback(field.name) || field.name,
      );
      label.appendChild(labelText);
      row.appendChild(label);

      let input;
      if (field.type === 'select') {
        input = document.createElement('select');
        for (const opt of (field.options || [])) {
          // voluptuous_serialize emits [value, label] pairs.
          const [value, text] = Array.isArray(opt) ? opt : [opt, opt];
          const el = document.createElement('option');
          el.value = value;
          el.textContent = text;
          input.appendChild(el);
        }
        if (field.default !== undefined) input.value = field.default;
      } else if (field.type === 'boolean') {
        input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = !!field.default;
      } else if (field.type === 'integer') {
        input = document.createElement('input');
        input.type = 'number';
        if (field.valueMin !== undefined) input.min = field.valueMin;
        if (field.valueMax !== undefined) input.max = field.valueMax;
        if (field.default !== undefined) input.value = field.default;
      } else {
        // 'string' plus any future type we don't know -- a text box is the
        // safest degradation.
        input = document.createElement('input');
        input.type = 'text';
        if (field.default !== undefined) input.value = field.default;
      }
      input.id = `flow-field-${field.name}`;
      input.dataset.flowField = field.name;
      input.dataset.flowType = field.type || 'string';
      input.dataset.flowOptional = field.optional ? '1' : '';
      // Enter anywhere in the form submits the step -- typing a name and
      // hitting Enter must behave like clicking the submit button.
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          this._submitFlowStep();
        }
      });

      const frame = this._frameSettingsTarget;
      const isOfficialFraimic = this._isOfficialFraimicFrame(frame);
      const powerField = field.name === 'frame_always_on';

      if (isOfficialFraimic && powerField) {
        // Read-only: show last *detected* value from the frame.
        if (field.name === 'frame_always_on' && frame.keepAwakeActual != null) {
          input.checked = !!frame.keepAwakeActual;
        }
        input.disabled = true;
        row.classList.add('flow-field-disabled');
      }

      row.appendChild(input);

      // Compact help behind "?": no wall of secondary text under every field.
      let helpText = '';
      if (field.name === 'frame_always_on') {
        helpText = isOfficialFraimic
          ? 'Detected from the frame. Official Fraimic hardware does not allow changing always-on from Home Assistant.'
          : (this._flowText(`${stepKey}.data_description.${field.name}`, '')
            || 'When on, the frame stays on Wi‑Fi and never sleeps (high battery use — best when powered).');
      } else {
        // Other options fields: keep optional description via ? only when present.
        helpText = this._flowText(`${stepKey}.data_description.${field.name}`, '') || '';
      }
      if (helpText) this._attachFlowHelp(label, row, helpText);

      if (errorCode) {
        const category = stepKey.includes('.options.') ? 'options' : 'config';
        const err = document.createElement('div');
        err.className = 'flow-field-error';
        err.textContent = this._flowText(
          `component.digital_frames.${category}.error.${errorCode}`,
          errorCode,
        );
        row.appendChild(err);
      }
      return row;
    }

    _collectFlowValues() {
      const body = this.shadowRoot.getElementById('flow-modal-body');
      const values = {};
      for (const input of body.querySelectorAll('[data-flow-field]')) {
        const name = input.dataset.flowField;
        switch (input.dataset.flowType) {
          case 'boolean':
            values[name] = input.checked;
            break;
          case 'integer': {
            const n = parseInt(input.value, 10);
            if (!isNaN(n)) values[name] = n;
            break;
          }
          default:
            // Empty optional strings are sent as "" on purpose: an empty
            // host is the "scan my network instead" signal in
            // async_step_user.
            values[name] = input.value;
        }
      }
      return values;
    }

    async _submitFlowStep(overrideValues) {
      const modal = this._flowModal;
      if (!modal || !modal.step) return;
      // Form steps collect field values; menu steps pass { next_step_id }.
      if (!overrideValues && modal.step.type !== 'form') return;
      const submitBtn = this.shadowRoot.getElementById('flow-modal-submit');
      const values = overrideValues || this._collectFlowValues();
      submitBtn.disabled = true;
      submitBtn.textContent = 'Working…';
      try {
        const result = await this._flowSubmit(modal.base, modal.flowId, values);
        if (this._flowModal !== modal) return;   // closed mid-flight
        this._renderFlowStep(result);
      } catch (err) {
        if (this._flowModal !== modal) return;
        submitBtn.disabled = false;
        submitBtn.textContent = 'Next';
        this._showFlowError(err.message);
      }
    }

    // -----------------------------------------------------------------------
    // Frame management: embedded add / rename / reconfigure / remove
    // -----------------------------------------------------------------------

    _openAddFrameFlow() {
      this._openFlowModal({
        title: 'Add Frame',
        base: '/api/config/config_entries/flow',
        start: () => this._startConfigFlow(),
        userInitiated: true,
        loadingText: 'Starting…',
        onDone: () => {
          this._onboardingFrameAdded();
          this._refreshAfterEntryChange();
        },
      });
    }

    async _refreshAfterEntryChange() {
      // HA sets the new entry up asynchronously after create_entry -- give
      // it a beat before re-reading, same pattern as the reload button.
      await new Promise((r) => setTimeout(r, 2000));
      if (this._disposed) return;
      await this._discoverFrames();
      this._renderFrames();
      await this._loadWalls();
      if (this._activeWallId === 'default') {
        this._openWall('default');
      } else {
        this._renderWallsSubview();
      }
    }

    _wireFrameSettingsMenu() {
      const overlay = this.shadowRoot.getElementById('frame-settings-overlay');
      const fb      = this.shadowRoot.getElementById('frame-settings-fb');

      const close = () => {
        this._frameSettingsTarget = null;
        this._stagedOrientation = null;
        overlay.style.display = 'none';
      };
      this.shadowRoot.getElementById('frame-settings-close')
        .addEventListener('click', close);
      overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

      this.shadowRoot.getElementById('frame-settings-resend')
        .addEventListener('click', (e) => {
          const resendBtn = e.currentTarget;
          const frame = this._frameSettingsTarget;
          if (!frame || resendBtn.disabled) return;
          this._resendFrameImage(frame, resendBtn);
        });

      this.shadowRoot.getElementById('frame-settings-save')
        .addEventListener('click', async (e) => {
          // Capture the button synchronously: this is a composed (bubbles
          // out of the shadow root) click event, and once the handler
          // suspends at the first await below, dispatch keeps retargeting
          // e.target for every listener further up the (still-unwinding)
          // composed path -- reading e.target again after an await sees
          // whatever that later retargeting left behind (the panel host
          // element), not the button, so `.disabled = false` in `finally`
          // would silently hit the wrong element and leave the real button
          // disabled forever.
          const saveBtn = e.currentTarget;
          const frame = this._frameSettingsTarget;
          if (!frame) return;
          const name = this.shadowRoot.getElementById('frame-settings-name').value.trim();
          const nameChanged = !!name && name !== frame.title;
          const committedOrientation = frame.orientationLocked ? frame.orientation : 'auto';
          const orientationChanged = this._stagedOrientation !== null
            && this._stagedOrientation !== committedOrientation;

          if (!nameChanged && !orientationChanged) { close(); return; }

          saveBtn.disabled = true;
          try {
            if (nameChanged) {
              // Two registries to update: the config entry's title (panel
              // cards, Settings → Integrations) AND the device registry's
              // user-facing name (device page, entity names) -- entry title
              // alone leaves the device showing its creation-time name.
              await this._hass.callWS({
                type: 'config_entries/update',
                entry_id: frame.entryId,
                title: name,
              });
              if (frame.deviceId) {
                await this._hass.callWS({
                  type: 'config/device_registry/update',
                  device_id: frame.deviceId,
                  name_by_user: name,
                });
              }
            }
            if (orientationChanged && frame.orientationEntityId) {
              const target = this._stagedOrientation;
              const option = target === 'auto'
                ? (frame.driver === 'meural' ? 'Follow device (gsensor)' : 'Auto (any picture, Fraimic default)')
                : (target === 'portrait' ? 'Portrait' : 'Landscape');
              await this._hass.callService('select', 'select_option', {
                entity_id: frame.orientationEntityId,
                option: option,
              });
              this._renderWallCanvas();
            }
            close();
            await this._refreshAfterEntryChange();
          } catch (err) {
            fb.className = 'feedback err';
            fb.textContent = `Save failed: ${err.message || err.code || err}`;
            fb.style.display = 'block';
          } finally {
            saveBtn.disabled = false;
          }
        });

      this.shadowRoot.getElementById('frame-info-portrait')
        .addEventListener('click', () => this._stageFrameOrientation('portrait'));
      this.shadowRoot.getElementById('frame-info-landscape')
        .addEventListener('click', () => this._stageFrameOrientation('landscape'));
      this.shadowRoot.getElementById('frame-info-poll')
        .addEventListener('click', () => this._pollFrameOrientation());
    }

    // Orientation lock changes are staged locally (icon highlight only) and
    // only actually applied when Save Changes is clicked -- matches the name
    // field, which has never auto-saved either. The one exception is the
    // Rediscover button (_pollFrameOrientation): a fresh device read is not
    // a user edit, so it always takes effect immediately.
    _stageFrameOrientation(target) {
      const frame = this._frameSettingsTarget;
      if (!frame || !frame.orientationEntityId) return;
      const committed = frame.orientationLocked ? frame.orientation : 'auto';
      const current = this._stagedOrientation !== null ? this._stagedOrientation : committed;
      this._stagedOrientation = (current === target) ? 'auto' : target;
      this._renderFrameOrientationDisplay();
    }

    async _pollFrameOrientation() {
      const frame = this._frameSettingsTarget;
      if (!frame || !frame.entryId) return;
      const pollBtn = this.shadowRoot.getElementById('frame-info-poll');
      const fb = this.shadowRoot.getElementById('frame-settings-fb');
      pollBtn.disabled = true;
      try {
        await this._apiUpdate('/api/digital_frames/frame/poll_orientation', {
          method: 'POST',
          body: { entry_id: frame.entryId },
        });
        await this._discoverFrames();
        const updatedFrame = this._frames.find(f => f.entryId === frame.entryId);
        if (updatedFrame) {
          this._openFrameSettingsMenu(updatedFrame);
        }
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Rediscover failed: ${err.message || err}`;
        fb.style.display = 'block';
      } finally {
        pollBtn.disabled = false;
      }
    }

    // Renders the orientation text + active icon state from the staged
    // selection if one is pending, falling back to the committed
    // (server-confirmed) lock otherwise.
    _renderFrameOrientationDisplay() {
      const frame = this._frameSettingsTarget;
      if (!frame) return;
      const orientEl = this.shadowRoot.getElementById('frame-info-orientation');
      const portraitBtn = this.shadowRoot.getElementById('frame-info-portrait');
      const landscapeBtn = this.shadowRoot.getElementById('frame-info-landscape');

      const committed = frame.orientationLocked ? frame.orientation : 'auto';
      const effective = this._stagedOrientation !== null ? this._stagedOrientation : committed;

      if (effective === 'portrait' || effective === 'landscape') {
        const displayVal = effective.charAt(0).toUpperCase() + effective.slice(1);
        orientEl.textContent = `${displayVal} (Locked)`;
        portraitBtn.classList.toggle('active', effective === 'portrait');
        landscapeBtn.classList.toggle('active', effective === 'landscape');
      } else {
        if (frame.deviceOrientation) {
          const displayVal = frame.deviceOrientation.charAt(0).toUpperCase() + frame.deviceOrientation.slice(1);
          orientEl.textContent = `${displayVal} (Discovered)`;
        } else {
          orientEl.textContent = 'Auto';
        }
        portraitBtn.classList.remove('active');
        landscapeBtn.classList.remove('active');
      }
    }

    _openLibraryModal() {
      this._setTab('my_gallery');
    }

    _closeLibraryModal() {
      this._setTab('walls');
    }

    _wireSettingsModal() {
      const overlay = this.shadowRoot.getElementById('settings-modal-overlay');
      const close = () => { overlay.style.display = 'none'; };
      this.shadowRoot.getElementById('settings-modal-close').addEventListener('click', close);
      overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
      this.shadowRoot.getElementById('backend-select')
        .addEventListener('change', (e) => this._renderBackendConfig(e.target.value));
      this.shadowRoot.getElementById('ai-tagging-checkbox')
        .addEventListener('change', (e) => this._toggleAiTagging(e.target.checked));
      const openBtn = this.shadowRoot.getElementById('settings-open-btn');
      if (openBtn) openBtn.addEventListener('click', () => this._openSettingsModal());
      const checkBtn = this.shadowRoot.getElementById('settings-update-check');
      if (checkBtn) {
        checkBtn.addEventListener('click', () => this._refreshUpdateStatus({ force: true }));
      }
      const installBtn = this.shadowRoot.getElementById('settings-update-install');
      if (installBtn) {
        installBtn.addEventListener('click', () => this._installIntegrationUpdate());
      }
      const restartBtn = this.shadowRoot.getElementById('settings-update-restart');
      if (restartBtn) {
        restartBtn.addEventListener('click', () => this._restartHomeAssistant());
      }
    }

    _openSettingsModal() {
      const sel = this.shadowRoot.getElementById('backend-select');
      sel.value = this._backend;
      this._renderBackendConfig(this._backend);
      this.shadowRoot.getElementById('settings-fb').style.display = 'none';
      this.shadowRoot.getElementById('settings-modal-overlay').style.display = 'flex';
      this._refreshUpdateStatus();
    }

    async _apiUpdate(path, { method = 'GET', body = null } = {}) {
      const opts = {
        method,
        headers: {
          Authorization: `Bearer ${this._hass.auth.data.access_token}`,
        },
      };
      if (body != null) {
        opts.headers['Content-Type'] = 'application/json';
        opts.body = JSON.stringify(body);
      }
      const resp = await fetch(path, opts);
      const text = await resp.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch (_) { data = { message: text }; }
      if (!resp.ok) {
        const msg = (data && (data.message || data.error)) || `HTTP ${resp.status}`;
        throw new Error(msg);
      }
      return data;
    }

    async _refreshUpdateStatus({ force = false } = {}) {
      const statusEl = this.shadowRoot.getElementById('settings-update-status');
      const installBtn = this.shadowRoot.getElementById('settings-update-install');
      const restartBtn = this.shadowRoot.getElementById('settings-update-restart');
      const checkBtn = this.shadowRoot.getElementById('settings-update-check');
      if (!statusEl) return;

      if (!this._isAdmin()) {
        statusEl.textContent = 'Admin access required to check for updates.';
        if (installBtn) installBtn.style.display = 'none';
        if (restartBtn) restartBtn.style.display = 'none';
        if (checkBtn) checkBtn.style.display = 'none';
        return;
      }

      statusEl.textContent = force ? 'Checking GitHub for updates…' : 'Loading…';
      if (installBtn) installBtn.style.display = 'none';
      try {
        const path = force ? '/api/digital_frames/update/check' : '/api/digital_frames/update';
        const data = force
          ? await this._apiUpdate(path, { method: 'POST' })
          : await this._apiUpdate(path);
        this._lastUpdateStatus = data;
        this._renderUpdateBanner(data);
        const installed = data.installed || data.disk || '?';
        const running = data.running || '';
        const latest = data.latest || '?';
        const needsRestart = !!data.needs_restart
          || (running && installed && running !== installed);
        let html = `On disk <strong>v${this._esc(installed)}</strong>`;
        if (running && running !== installed) {
          html += ` · HA still running <strong>v${this._esc(running)}</strong>`;
        } else if (running) {
          html += ` · running <strong>v${this._esc(running)}</strong>`;
        }
        if (data.update_available) {
          html += ` · Latest <strong>v${this._esc(latest)}</strong> available`;
          if (data.release_url) {
            html += ` · <a href="${this._esc(data.release_url)}" target="_blank" rel="noopener">notes</a>`;
          }
          if (installBtn) {
            installBtn.style.display = '';
            installBtn.disabled = false;
            installBtn.textContent = `Install v${latest}`;
          }
        } else if (needsRestart) {
          html += ' · <strong>Restart required</strong> to load the new files';
          if (installBtn) installBtn.style.display = 'none';
        } else {
          html += ' · up to date';
          if (installBtn) installBtn.style.display = 'none';
        }
        statusEl.innerHTML = html;
        if (restartBtn) restartBtn.style.display = needsRestart ? '' : 'none';
      } catch (err) {
        statusEl.textContent = `Could not check updates: ${err.message}`;
      }
    }

    // Dashboard banner when a newer release is available (admins only).
    // Dismissal is per-version server-side — a later release re-shows it.
    async _refreshUpdateBanner() {
      if (!this._isAdmin()) {
        this._renderUpdateBanner(null);
        return;
      }
      try {
        const data = await this._apiUpdate('/api/digital_frames/update');
        this._lastUpdateStatus = data;
        this._renderUpdateBanner(data);
      } catch (err) {
        // Silent: banner is optional; Settings still exposes the full check.
        console.warn('[fraimic-panel] update banner check failed:', err);
        this._renderUpdateBanner(null);
      }
    }

    _renderUpdateBanner(data) {
      const banner = this.shadowRoot.getElementById('update-banner');
      if (!banner) return;
      const show = !!(data && data.banner_visible && data.update_available && data.latest);
      if (!show) {
        banner.style.display = 'none';
        banner.innerHTML = '';
        return;
      }
      const latest = data.latest;
      const installed = data.installed || data.disk || '?';
      banner.innerHTML = '';
      const text = document.createElement('span');
      text.className = 'update-banner-text';
      text.innerHTML = `⬆ Digital Frames <strong>v${this._esc(latest)}</strong> is available`
        + ` (you have v${this._esc(installed)})`;
      banner.appendChild(text);
      const installBtn = document.createElement('button');
      installBtn.type = 'button';
      installBtn.className = 'banner-add-btn';
      installBtn.id = 'update-banner-install';
      installBtn.textContent = `Install v${latest}`;
      installBtn.addEventListener('click', () => {
        this._openSettingsModal();
        this._installIntegrationUpdate();
      });
      banner.appendChild(installBtn);
      const dismissBtn = document.createElement('button');
      dismissBtn.type = 'button';
      dismissBtn.className = 'banner-dismiss-btn';
      dismissBtn.id = 'update-banner-dismiss';
      dismissBtn.textContent = 'Dismiss';
      dismissBtn.addEventListener('click', () => this._dismissUpdateBanner(latest));
      banner.appendChild(dismissBtn);
      banner.style.display = 'flex';
    }

    async _dismissUpdateBanner(version) {
      const banner = this.shadowRoot.getElementById('update-banner');
      if (banner) {
        banner.style.display = 'none';
        banner.innerHTML = '';
      }
      try {
        await this._apiUpdate('/api/digital_frames/update/dismiss', {
          method: 'POST',
          body: { version },
        });
        if (this._lastUpdateStatus) {
          this._lastUpdateStatus.banner_visible = false;
          this._lastUpdateStatus.banner_dismissed_version = version;
        }
      } catch (err) {
        console.warn('[fraimic-panel] dismiss update banner failed:', err);
        // Optimistic hide already applied; re-check so a failed dismiss returns.
        this._refreshUpdateBanner();
      }
    }

    async _installIntegrationUpdate() {
      const statusEl = this.shadowRoot.getElementById('settings-update-status');
      const installBtn = this.shadowRoot.getElementById('settings-update-install');
      const restartBtn = this.shadowRoot.getElementById('settings-update-restart');
      const fb = this.shadowRoot.getElementById('settings-fb');
      if (installBtn) {
        installBtn.disabled = true;
        installBtn.textContent = 'Installing…';
      }
      if (statusEl) statusEl.textContent = 'Downloading and installing…';
      try {
        const version = this._lastUpdateStatus && this._lastUpdateStatus.latest;
        const result = await this._apiUpdate('/api/digital_frames/update/install', {
          method: 'POST',
          body: version ? { version } : {},
        });
        if (statusEl) {
          statusEl.textContent = result.message || 'Installed. Restart Home Assistant to load it.';
        }
        if (fb) {
          fb.className = 'feedback ok';
          fb.textContent = result.message || 'Update installed.';
          fb.style.display = 'block';
        }
        if (restartBtn) restartBtn.style.display = '';
        if (installBtn) installBtn.style.display = 'none';
        // Installed version is now on disk — hide the "available" banner.
        if (this._lastUpdateStatus) {
          this._lastUpdateStatus.update_available = false;
          this._lastUpdateStatus.banner_visible = false;
          this._lastUpdateStatus.installed = result.installed || this._lastUpdateStatus.latest;
          this._lastUpdateStatus.disk = result.disk || this._lastUpdateStatus.installed;
          this._lastUpdateStatus.needs_restart = true;
        }
        this._renderUpdateBanner(this._lastUpdateStatus);
      } catch (err) {
        if (statusEl) statusEl.textContent = `Install failed: ${err.message}`;
        if (fb) {
          fb.className = 'feedback err';
          fb.textContent = err.message;
          fb.style.display = 'block';
        }
        if (installBtn) {
          installBtn.disabled = false;
          installBtn.textContent = 'Install update';
        }
      }
    }

    async _restartHomeAssistant() {
      if (!window.confirm(
        'Restart Home Assistant now? The UI will disconnect for a minute or two.'
      )) {
        return;
      }
      const statusEl = this.shadowRoot.getElementById('settings-update-status');
      try {
        await this._apiUpdate('/api/digital_frames/update/restart', { method: 'POST' });
        if (statusEl) statusEl.textContent = 'Home Assistant is restarting…';
      } catch (err) {
        if (statusEl) statusEl.textContent = `Restart failed: ${err.message}`;
      }
    }

    _formatWakeInstant(iso) {
      if (!iso) return '';
      const when = new Date(iso);
      if (Number.isNaN(when.getTime())) return String(iso);
      return when.toLocaleString();
    }

    _wakeInfoText(frame) {
      if (!frame) return '';
      if (frame.wakeScheduleConflict) return frame.wakeScheduleConflict;
      const parts = [];
      if (frame.nextWake) parts.push(this._formatWakeInstant(frame.nextWake));
      if (frame.wakeScheduleNote) parts.push(frame.wakeScheduleNote);
      return parts.join(' ');
    }

    _wakeHint(frame) {
      const text = this._wakeInfoText(frame);
      return text ? ` ${text}` : '';
    }

    _openFrameSettingsMenu(frame) {
      this._frameSettingsTarget = frame;
      this._stagedOrientation = null;
      this.shadowRoot.getElementById('frame-settings-title').textContent = 'Frame Information';
      this.shadowRoot.getElementById('frame-settings-name').value = frame.title;

      this.shadowRoot.getElementById('frame-info-ip').textContent = frame.host || 'Unknown';

      const uiLink = this.shadowRoot.getElementById('frame-ui-link');
      if (frame.host) {
        if (frame.driver === 'meural') {
          uiLink.href = `http://${frame.host}/remote`;
          uiLink.style.display = 'inline-flex';
        } else if (frame.driver === 'fraimic' || !frame.driver) {
          uiLink.href = `http://${frame.host}/portal`;
          uiLink.style.display = 'inline-flex';
        } else {
          uiLink.style.display = 'none';
        }
      } else {
        uiLink.style.display = 'none';
      }

      const keepAwakeRow = this.shadowRoot.getElementById('frame-info-keep-awake-row');
      const keepAwakeVal = this.shadowRoot.getElementById('frame-info-keep-awake');
      if (frame.keepAwakeActual !== null && frame.keepAwakeActual !== undefined) {
        keepAwakeVal.textContent = frame.keepAwakeActual ? 'Yes' : 'No';
        if (frame.sleepMinutesActual !== null && frame.sleepMinutesActual !== undefined) {
          keepAwakeVal.textContent += ` (Sleep: ${frame.sleepMinutesActual}m)`;
        }
        keepAwakeRow.style.display = 'flex';
      } else {
        keepAwakeRow.style.display = 'none';
      }

      const onDeckRow = this.shadowRoot.getElementById('frame-info-on-deck-row');
      const onDeckVal = this.shadowRoot.getElementById('frame-info-on-deck');
      if (onDeckRow && onDeckVal) {
        if (frame.queued) {
          const deckId = frame.queuedImageId || frame.lastImageId;
          let label = 'Waiting for frame wake';
          if (deckId) {
            const img = (this._images || []).find((i) => i.image_id === deckId);
            const name = img ? (img.filename || img.name || deckId) : deckId;
            label = name;
          }
          if (frame.queuedAt) {
            try {
              const when = new Date(frame.queuedAt * 1000);
              if (!Number.isNaN(when.getTime())) {
                label += ` · queued ${when.toLocaleString()}`;
              }
            } catch (_) { /* ignore */ }
          }
          onDeckVal.textContent = label;
          onDeckRow.style.display = 'flex';
        } else {
          onDeckRow.style.display = 'none';
        }
      }

      const wakeRow = this.shadowRoot.getElementById('frame-info-wake-row');
      const wakeVal = this.shadowRoot.getElementById('frame-info-wake');
      if (wakeRow && wakeVal) {
        const wakeText = this._wakeInfoText(frame);
        if (wakeText) {
          wakeVal.textContent = wakeText;
          wakeRow.style.display = 'flex';
        } else {
          wakeRow.style.display = 'none';
        }
      }

      const orientBtns = this.shadowRoot.getElementById('frame-info-orientation-btns');
      this._renderFrameOrientationDisplay();

      const hasBtns = !!frame.orientationEntityId;
      orientBtns.style.display = hasBtns ? 'flex' : 'none';

      // Samsung and Roku frames have no accelerometer/gsensor --
      // device_orientation is always null for those drivers (see
      // samsung_coordinator.py / roku_coordinator.py), so Rediscover would
      // never do anything but spin and reset to "Auto".
      const pollBtn = this.shadowRoot.getElementById('frame-info-poll');
      pollBtn.style.display =
        frame.driver === 'samsung' || frame.driver === 'roku' ? 'none' : 'flex';

       const state = this._hass && frame.entityId ? this._hass.states[frame.entityId] : null;
       let batteryHtml = 'N/A';
       if (state) {
         const isChargingByAttr = state.attributes && (state.attributes.charging === true || state.attributes.is_charging === true);
         let isCharging = isChargingByAttr;
         if (!isCharging && frame.entityId) {
           const chargingEntityId = frame.entityId.replace('_battery', '_charging');
           const chargingState = this._hass.states[chargingEntityId];
           if (chargingState && (chargingState.state === 'on' || chargingState.state === 'true' || chargingState.state === 'True')) {
             isCharging = true;
           }
         }

         const pct = parseFloat(state.state);
         const hasBattery = state.attributes && (
           state.attributes.device_class === 'battery' ||
           state.attributes.unit_of_measurement === '%' ||
           (frame.entityId || '').includes('battery')
         );

         const attrs = state.attributes || {};
         const isOnline = state.state !== 'unavailable'
           && state.state !== 'unknown'
           && attrs.online !== false;

         if (isCharging) {
           if (isNaN(pct) || pct === 0 || !hasBattery) {
             batteryHtml = '<span style="color:#4caf50">🔌 Plugged in</span>';
           } else {
             batteryHtml = `<span style="color:#4caf50">⚡ Charging (${pct}%)</span>`;
           }
         } else if (hasBattery && !isNaN(pct)) {
           batteryHtml = isOnline
             ? `${pct}%`
             : `${pct}% <span style="opacity:.75">(last known · asleep)</span>`;
         }
       }
       this.shadowRoot.getElementById('frame-info-battery').innerHTML = batteryHtml;

      const fb = this.shadowRoot.getElementById('frame-settings-fb');
      fb.style.display = 'none';
      this._syncFrameResendButton(frame);
      this.shadowRoot.getElementById('frame-settings-overlay').style.display = 'flex';
    }

    // Library id, a saved full-quality payload (can_resend), or a preview
    // left by a send in this session. A preview alone from before Resend
    // existed still enables the button; the API returns a clear error if
    // only the low-res thumbnail was kept.
    _frameCanResend(frame) {
      if (!frame) return false;
      if (frame.canResend) return true;
      return !!(frame.lastImageId || frame.hasThumbnail);
    }

    _syncFrameResendButton(frame) {
      const btn = this.shadowRoot.getElementById('frame-settings-resend');
      if (!btn) return;
      const can = this._frameCanResend(frame);
      btn.disabled = !can;
      btn.textContent = '↻ Resend to frame';
      btn.title = can
        ? "Send this frame's current image to it again"
        : 'No image has been sent to this frame yet';
    }

    async _resendFrameImage(frame, btn) {
      const fb = this.shadowRoot.getElementById('frame-settings-fb');
      btn.disabled = true;
      btn.textContent = 'Resending…';
      fb.style.display = 'none';
      try {
        const resp = await fetch('/api/digital_frames/frame/resend', {
          method: 'POST',
          headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ entry_id: frame.entryId }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          throw new Error(data.message || `HTTP ${resp.status}`);
        }
        frame.canResend = true;
        fb.className = 'feedback ok';
        fb.textContent = data.queued
          ? (data.message || 'Frame is asleep — the image is queued and will be sent when it wakes up.')
          : 'Resent to the frame.';
        fb.style.display = 'block';
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = err.message || 'Resend failed';
        fb.style.display = 'block';
      } finally {
        this._syncFrameResendButton(this._frameSettingsTarget || frame);
      }
    }

    _openFrameConfigureFlow(frame) {
      this._frameSettingsTarget = frame;
      this._openFlowModal({
        title: `Configure ${frame.title}`,
        base: '/api/config/config_entries/options/flow',
        start: () => this._startOptionsFlow(frame.entryId),
        userInitiated: true,
        onDone: () => this._refreshAfterEntryChange(),
      });
    }

    // -----------------------------------------------------------------------
    // Discovered-frames banner: frames found by the backend's periodic scan
    // (or DHCP) surface here too, not just on HA's Settings page. Clicking
    // Add resumes that exact pending flow -- straight to the naming step.
    // -----------------------------------------------------------------------

    _isDiscoveryFlow(flow) {
      const source = flow && flow.context && flow.context.source;
      return flow && flow.handler === 'digital_frames'
        && !['user', 'import', 'reconfigure'].includes(source);
    }

    _requestDiscoveryScan() {
      // Frames sleep, so the backend's boot-time sweep goes stale --
      // opening the panel re-runs it, and results land on the banner via
      // the flow subscription. Fire-and-forget: a failed rescan just means
      // the banner shows the last sweep's state.
      if (!this._isAdmin()) return;
      fetch('/api/digital_frames/discovery/scan', {
        method: 'POST',
        headers: this._authHeaders(),
      }).catch(() => {});
    }

    async _subscribeDiscoveredFlows() {
      if (!this._isAdmin()) return;   // flow/progress APIs are admin-only
      this._requestDiscoveryScan();
      try {
        this._flowSubUnsub = await this._hass.connection.subscribeMessage(
          (events) => {
            for (const ev of (Array.isArray(events) ? events : [events])) {
              if (ev.type === 'removed') {
                delete this._discoveredFlows[ev.flow_id];
              } else if (ev.flow && this._isDiscoveryFlow(ev.flow)) {
                this._discoveredFlows[ev.flow.flow_id] = ev.flow;
              }
            }
            this._renderDiscoveryBanner();
          },
          { type: 'config_entries/flow/subscribe' },
        );
      } catch (err) {
        // Older HA cores don't have flow/subscribe -- fall back to a
        // one-shot snapshot, refreshed whenever a flow modal closes (see
        // _closeFlowModal).
        await this._refreshDiscoveredFlowsOnce();
      }
    }

    async _refreshDiscoveredFlowsOnce() {
      if (!this._isAdmin()) return;
      try {
        const flows = await this._hass.callWS({ type: 'config_entries/flow/progress' });
        this._discoveredFlows = {};
        for (const flow of (flows || [])) {
          if (this._isDiscoveryFlow(flow)) this._discoveredFlows[flow.flow_id] = flow;
        }
        this._renderDiscoveryBanner();
      } catch (err) {
        console.warn('[fraimic-panel] discovered-flow refresh failed:', err);
      }
    }

    _renderDiscoveryBanner() {
      const banner = this.shadowRoot.getElementById('discovery-banner');
      if (!banner) return;
      const flows = Object.values(this._discoveredFlows);
      if (!flows.length || !this._isAdmin()) {
        banner.style.display = 'none';
        banner.innerHTML = '';
        if (this._onboarding && this._onboarding.step === 2) this._renderOnboardingStep();
        return;
      }
      banner.innerHTML = '';
      const label = document.createElement('span');
      label.textContent = flows.length === 1
        ? '📡 1 frame found on your network:'
        : `📡 ${flows.length} frames found on your network:`;
      banner.appendChild(label);
      for (const flow of flows) {
        const name = (flow.context && flow.context.title_placeholders
          && flow.context.title_placeholders.name) || 'frame';
        const btn = document.createElement('button');
        btn.className = 'banner-add-btn';
        btn.textContent = `＋ Add ${name}`;
        btn.addEventListener('click', () => this._openDiscoveredFlow(flow));
        banner.appendChild(btn);
      }
      banner.style.display = 'flex';
      // The wizard's Frames step mirrors this list -- keep it in sync as
      // subscribe events arrive.
      if (this._onboarding && this._onboarding.step === 2) this._renderOnboardingStep();
    }

    _openDiscoveredFlow(flow) {
      this._openFlowModal({
        title: 'Add Frame',
        base: '/api/config/config_entries/flow',
        // GET on a pending flow re-serves its current step (the naming
        // form) without restarting anything.
        start: () => this._flowGet('/api/config/config_entries/flow', flow.flow_id),
        userInitiated: false,   // cancel must NOT delete a discovered flow
        onDone: () => {
          delete this._discoveredFlows[flow.flow_id];
          this._renderDiscoveryBanner();
          this._onboardingFrameAdded();
          this._refreshAfterEntryChange();
        },
      });
    }

    // -----------------------------------------------------------------------
    // First-run onboarding: a 6-step tour that teaches Frames, Walls,
    // Scenes, and the Library, gets a first frame added (step 2 embeds the
    // real Add-Frame flow), and picks a storage backend (step 5 mounts the
    // real backend picker inline). Completing or skipping sets a
    // server-side flag, so one dismissal retires it install-wide.
    // -----------------------------------------------------------------------

    _wireOnboarding() {
      this.shadowRoot.getElementById('onboarding-skip')
        .addEventListener('click', () => this._finishOnboarding());
      // Deliberately no backdrop-click dismiss: "Skip →" / "I already know
      // my way around" / "Go to Dashboard" are the explicit exits.
    }

    async _maybeOpenOnboarding() {
      // An errored initial load means the data is UNKNOWN, not absent --
      // no zero-state messaging of any kind until a healthy load says so.
      // (Dashboard loads are all settled by the time this runs; only the
      // Add-ons catalog may still be in flight, and it gates nothing here.)
      if (this._initLoadErrors.size) return;
      if (!this._isAdmin()) {
        // The wizard's actions (config flows, backend switching) are
        // admin-only; at zero frames non-admins get a pointer instead.
        if (!this._frames.length) {
          const fb = this.shadowRoot.getElementById('wall-fb');
          fb.className = 'feedback';
          fb.textContent = 'No frames configured yet — ask your Home Assistant administrator to add one.';
          fb.style.display = 'block';
        }
        return;
      }
      let complete;
      try {
        const resp = await fetch('/api/digital_frames/onboarding', { headers: this._authHeaders() });
        // Fail closed on ANY unhealthy read -- a thrown fetch, a non-JSON
        // body, or an error status whose JSON body simply lacks `complete`
        // must never read as "not completed" and flash the tour.
        if (!resp.ok) return;
        complete = !!(await resp.json()).complete;
      } catch (err) {
        return;
      }
      if (complete) return;
      this._onboarding = { step: 1, storage: this._backend || 'local', framesAdded: 0 };
      this._renderOnboardingStep();
      this.shadowRoot.getElementById('onboarding-overlay').style.display = 'flex';
    }

    _renderOnboardingStep() {
      const wizard = this._onboarding;
      if (!wizard) return;
      const body = this.shadowRoot.getElementById('onboarding-body');

      this.shadowRoot.getElementById('onboarding-progress').style.width =
        `${Math.round((wizard.step / 6) * 100)}%`;
      const dots = this.shadowRoot.getElementById('onboarding-dots');
      dots.innerHTML = '';
      for (let i = 1; i <= 6; i++) {
        const dot = document.createElement('div');
        dot.className = 'ob-dot' + (i <= wizard.step ? ' active' : '');
        dots.appendChild(dot);
      }
      this.shadowRoot.getElementById('onboarding-skip').style.display =
        (wizard.step >= 2 && wizard.step <= 5) ? '' : 'none';

      if (wizard.step === 1) this._renderObWelcome(body);
      else if (wizard.step === 2) this._renderObFrames(body);
      else if (wizard.step === 3) this._renderObWalls(body);
      else if (wizard.step === 4) this._renderObScenes(body);
      else if (wizard.step === 5) this._renderObStorage(body);
      else this._renderObDone(body);
    }

    _obNext() {
      if (!this._onboarding) return;
      this._onboarding.step = Math.min(6, this._onboarding.step + 1);
      this._renderOnboardingStep();
    }

    _renderObWelcome(body) {
      body.innerHTML = `
        <div class="ob-step centered">
          <div style="width:76px;height:76px;border-radius:22px;background:linear-gradient(145deg,#03a9f4,#0284c7);display:flex;align-items:center;justify-content:center;margin:0 auto 24px;box-shadow:0 12px 32px rgba(3,169,244,.35)">
            <svg viewBox="0 0 24 24" width="38" height="38" fill="none" stroke="white" stroke-width="1.5"><rect x="2" y="3" width="20" height="16" rx="2"/><rect x="5" y="6" width="6" height="10" rx="1"/><rect x="13" y="6" width="6" height="4" rx="1"/><rect x="13" y="12" width="6" height="4" rx="1"/></svg>
          </div>
          <div style="font-size:13px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#03a9f4;margin-bottom:10px">Welcome to</div>
          <div style="font-size:36px;font-weight:800;color:#111827;letter-spacing:-.03em;margin-bottom:14px">Digital Frames</div>
          <div style="font-size:15px;color:#6b7280;line-height:1.75;max-width:400px;margin:0 auto 32px">Turn your e‑ink frames into a beautiful, voice-controlled gallery wall — managed directly from Home Assistant. No cloud, no account, no app.</div>
          <div style="display:flex;justify-content:center;gap:24px;margin-bottom:36px">
            <div style="text-align:center">
              <div style="font-size:22px;margin-bottom:4px">🖼</div>
              <div style="font-size:11px;font-weight:600;color:#374151">Any e‑ink frame</div>
            </div>
            <div style="text-align:center">
              <div style="font-size:22px;margin-bottom:4px">🎙</div>
              <div style="font-size:11px;font-weight:600;color:#374151">Voice-activated</div>
            </div>
            <div style="text-align:center">
              <div style="font-size:22px;margin-bottom:4px">⚡</div>
              <div style="font-size:11px;font-weight:600;color:#374151">Setup in minutes</div>
            </div>
          </div>
          <button class="ob-cta big" id="ob-next">Get started →</button>
          <button class="ob-ghost" id="ob-exit">I already know my way around</button>
        </div>`;
      body.querySelector('#ob-next').addEventListener('click', () => this._obNext());
      body.querySelector('#ob-exit').addEventListener('click', () => this._finishOnboarding());
    }

    _renderObFrames(body) {
      const wizard = this._onboarding;
      const discovered = Object.values(this._discoveredFlows || {});
      const bannerText = discovered.length
        ? `${discovered.length} frame${discovered.length === 1 ? '' : 's'} discovered on your network`
        : 'Scanning your network for frames…';
      const haveFrames = this._frames.length > 0 || wizard.framesAdded > 0;
      body.innerHTML = `
        <div class="ob-step">
          <div class="ob-illus">
            <div style="background:#fffbeb;border:1px solid #fde68a;border-radius:9px;padding:9px 12px;margin-bottom:10px;display:flex;align-items:center;gap:8px">
              <div style="width:8px;height:8px;border-radius:50%;background:#22c55e;flex-shrink:0;animation:ob-pulse 2s infinite"></div>
              <span style="font-size:11px;color:#92400e;font-weight:600;flex:1">${this._esc(bannerText)}</span>
              <div style="padding:4px 12px;background:#03a9f4;color:#fff;border-radius:6px;font-size:10px;font-weight:700;white-space:nowrap">+ Add</div>
            </div>
            <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px">
              <div style="background:#fff;border-radius:9px;overflow:hidden;box-shadow:0 1px 4px rgba(0,0,0,.09)">
                <div style="width:100%;height:54px;background:linear-gradient(135deg,#f97316,#fbbf24)"></div>
                <div style="padding:5px 7px"><div style="font-size:9px;font-weight:700;color:#111827">Living Room</div><div style="font-size:8px;color:#22c55e;margin-top:1px">● Online</div></div>
              </div>
              <div style="background:#fff;border-radius:9px;overflow:hidden;box-shadow:0 1px 4px rgba(0,0,0,.09)">
                <div style="width:100%;height:54px;background:linear-gradient(135deg,#0ea5e9,#7dd3fc)"></div>
                <div style="padding:5px 7px"><div style="font-size:9px;font-weight:700;color:#111827">Kitchen</div><div style="font-size:8px;color:#22c55e;margin-top:1px">● Online</div></div>
              </div>
              <div style="background:#fff;border-radius:9px;overflow:hidden;box-shadow:0 1px 4px rgba(0,0,0,.09)">
                <div style="width:100%;height:54px;background:linear-gradient(135deg,#16a34a,#86efac)"></div>
                <div style="padding:5px 7px"><div style="font-size:9px;font-weight:700;color:#111827">Office</div><div style="font-size:8px;color:#ef4444;margin-top:1px">● Offline</div></div>
              </div>
              <div style="background:#fff;border-radius:9px;overflow:hidden;box-shadow:0 1px 4px rgba(0,0,0,.09);opacity:.45">
                <div style="width:100%;height:54px;background:#e5e7eb;display:flex;align-items:center;justify-content:center">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#9ca3af" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                </div>
                <div style="padding:5px 7px"><div style="font-size:9px;font-weight:600;color:#9ca3af">Add…</div></div>
              </div>
            </div>
          </div>
          <div class="ob-eyebrow">Frames</div>
          <div class="ob-h1">Discover your frames</div>
          <div class="ob-copy">Digital Frames scans your local network and finds frames automatically. When one appears in the discovery banner, hit <strong>＋ Add</strong>, give it a name, and it lands on your dashboard instantly.</div>
          <div class="ob-tip">💡 You can also add a frame manually by IP address — handy if it sits on a network segment the scan can't reach. Make sure the frame is awake (tap it) when adding.</div>
          <div class="ob-actions">
            ${wizard.framesAdded > 0 ? `<p class="muted" style="margin:0 0 8px">✓ Frame added! It's waiting on your dashboard behind this tour.</p>` : ''}
            <button class="btn-primary" id="onboarding-add-btn">＋ Add ${haveFrames ? 'another' : 'your first'} frame</button>
            <div id="onboarding-discovered" style="margin-top:8px"></div>
          </div>
          <button class="ob-cta" id="ob-next">Got it →</button>
        </div>`;
      body.querySelector('#ob-next').addEventListener('click', () => this._obNext());
      body.querySelector('#onboarding-add-btn')
        .addEventListener('click', () => this._openAddFrameFlow());

      // Frames the background scan already found get one-click adds,
      // exactly like the dashboard's discovery banner.
      const list = body.querySelector('#onboarding-discovered');
      if (discovered.length) {
        const p = document.createElement('p');
        p.className = 'muted';
        p.style.margin = '0 0 6px';
        p.textContent = 'Already spotted on your network:';
        list.appendChild(p);
        for (const flow of discovered) {
          const name = (flow.context && flow.context.title_placeholders
            && flow.context.title_placeholders.name) || 'frame';
          const btn = document.createElement('button');
          btn.className = 'banner-add-btn';
          btn.style.margin = '0 6px 6px 0';
          btn.textContent = `＋ Add ${name}`;
          btn.addEventListener('click', () => this._openDiscoveredFlow(flow));
          list.appendChild(btn);
        }
      }
    }

    _renderObWalls(body) {
      body.innerHTML = `
        <div class="ob-step">
          <div class="ob-illus" style="display:flex;gap:12px;align-items:flex-start">
            <div style="flex:1">
              <div style="font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#6b7280;margin-bottom:8px;text-align:center">Default Wall</div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px">
                <div style="border-radius:6px;height:36px;background:linear-gradient(135deg,#f97316,#fbbf24);box-shadow:0 1px 4px rgba(0,0,0,.1)"></div>
                <div style="border-radius:6px;height:36px;background:linear-gradient(135deg,#0ea5e9,#7dd3fc);box-shadow:0 1px 4px rgba(0,0,0,.1)"></div>
                <div style="border-radius:6px;height:36px;background:linear-gradient(135deg,#8b5cf6,#c4b5fd);box-shadow:0 1px 4px rgba(0,0,0,.1)"></div>
                <div style="border-radius:6px;height:36px;background:linear-gradient(135deg,#16a34a,#86efac);box-shadow:0 1px 4px rgba(0,0,0,.1)"></div>
              </div>
              <div style="margin-top:7px;text-align:center;font-size:10px;color:#9ca3af">Auto grid</div>
            </div>
            <div style="flex-shrink:0;display:flex;flex-direction:column;align-items:center;gap:4px;padding-top:28px">
              <div style="width:1px;height:20px;background:#d1d5db"></div>
              <div style="font-size:8px;color:#9ca3af;font-weight:600">or</div>
              <div style="width:1px;height:20px;background:#d1d5db"></div>
            </div>
            <div style="flex:1">
              <div style="font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#6b7280;margin-bottom:8px;text-align:center">Custom Wall</div>
              <div style="background:#f8fafc;border:1.5px dashed #cbd5e1;border-radius:9px;height:90px;position:relative;overflow:hidden">
                <div style="position:absolute;left:6px;top:10px;width:52px;height:36px;background:linear-gradient(135deg,#f97316,#fbbf24);border-radius:5px;box-shadow:0 2px 8px rgba(0,0,0,.15)"></div>
                <div style="position:absolute;left:66px;top:18px;width:36px;height:56px;background:linear-gradient(135deg,#0ea5e9,#7dd3fc);border-radius:5px;box-shadow:0 2px 8px rgba(0,0,0,.15)"></div>
                <div style="position:absolute;right:6px;top:6px;width:44px;height:28px;background:linear-gradient(135deg,#16a34a,#86efac);border-radius:5px;box-shadow:0 2px 8px rgba(0,0,0,.15)"></div>
              </div>
              <div style="margin-top:7px;text-align:center;font-size:10px;color:#9ca3af">Free placement</div>
            </div>
          </div>
          <div class="ob-eyebrow">Walls</div>
          <div class="ob-h1">Organize your frames</div>
          <div class="ob-copy">Every frame lives on a wall. The <strong>Default Wall</strong> shows them all in a grid. Create a <strong>Custom Wall</strong> and drag frames to the exact position they occupy on your real wall — the layout mirrors reality.</div>
          <div class="ob-tip">💡 You can have multiple custom walls — one per room, one per mood, whatever makes sense.</div>
          <button class="ob-cta" id="ob-next">Got it →</button>
        </div>`;
      body.querySelector('#ob-next').addEventListener('click', () => this._obNext());
    }

    _renderObScenes(body) {
      body.innerHTML = `
        <div class="ob-step">
          <div class="ob-illus">
            <div style="display:flex;align-items:flex-start;margin-bottom:12px">
              <div style="flex:1;text-align:center">
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px;margin-bottom:6px">
                  <div style="border-radius:5px;height:32px;background:linear-gradient(135deg,#f97316,#fbbf24);display:flex;align-items:center;justify-content:center">
                    <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="white" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                  </div>
                  <div style="border-radius:5px;height:32px;background:linear-gradient(135deg,#0ea5e9,#7dd3fc);display:flex;align-items:center;justify-content:center">
                    <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="white" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                  </div>
                </div>
                <div style="font-size:9px;font-weight:700;color:#374151">① Stage images</div>
              </div>
              <div style="padding-top:12px;flex-shrink:0;margin:0 6px;color:#9ca3af">
                <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="9 18 15 12 9 6"/></svg>
              </div>
              <div style="flex:1;text-align:center">
                <div style="background:#fff;border-radius:7px;padding:6px 8px;margin-bottom:6px;box-shadow:0 1px 4px rgba(0,0,0,.08)">
                  <div style="font-size:9px;color:#6b7280;margin-bottom:3px">Scene</div>
                  <div style="font-size:9px;font-weight:700;color:#111827;margin-bottom:5px">Morning Setup</div>
                  <div style="display:flex;gap:4px">
                    <div style="flex:1;padding:3px;background:#03a9f4;border-radius:4px;text-align:center;font-size:8px;font-weight:700;color:#fff">Send</div>
                    <div style="flex:1;padding:3px;background:#f3f4f6;border-radius:4px;text-align:center;font-size:8px;font-weight:600;color:#374151">Save</div>
                  </div>
                </div>
                <div style="font-size:9px;font-weight:700;color:#374151">② Save scene</div>
              </div>
              <div style="padding-top:12px;flex-shrink:0;margin:0 6px;color:#9ca3af">
                <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="9 18 15 12 9 6"/></svg>
              </div>
              <div style="flex:1;text-align:center">
                <div style="display:flex;justify-content:center;gap:4px;margin-bottom:6px">
                  <div style="width:24px;height:24px;border-radius:50%;background:linear-gradient(135deg,#00b2ff,#005bff);display:flex;align-items:center;justify-content:center">
                    <svg viewBox="0 0 24 24" width="11" height="11" fill="white"><path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm-1 1.93c-3.94-.49-7-3.85-7-7.93h2c0 3.31 2.69 6 6 6s6-2.69 6-6h2c0 4.08-3.06 7.44-7 7.93V22h-2v-4.07z"/></svg>
                  </div>
                  <div style="width:24px;height:24px;border-radius:50%;background:linear-gradient(135deg,#ea4335,#fbbc05);display:flex;align-items:center;justify-content:center">
                    <svg viewBox="0 0 24 24" width="11" height="11" fill="white"><path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm-1 1.93c-3.94-.49-7-3.85-7-7.93h2c0 3.31 2.69 6 6 6s6-2.69 6-6h2c0 4.08-3.06 7.44-7 7.93V22h-2v-4.07z"/></svg>
                  </div>
                  <div style="width:24px;height:24px;border-radius:50%;background:linear-gradient(135deg,#ff8000,#ff4500);display:flex;align-items:center;justify-content:center">
                    <svg viewBox="0 0 24 24" width="11" height="11" fill="white"><path d="M3 12L12 3l9 9v9H3z"/></svg>
                  </div>
                </div>
                <div style="font-size:9px;font-weight:700;color:#374151">③ Say it</div>
              </div>
            </div>
            <div style="background:#1e293b;border-radius:8px;padding:8px 12px;display:flex;align-items:center;gap:8px">
              <div style="width:6px;height:6px;border-radius:50%;background:#22c55e;flex-shrink:0;animation:ob-pulse 2s infinite"></div>
              <span style="font-size:11px;color:#e2e8f0;font-style:italic">"Hey Alexa, activate Morning Setup"</span>
            </div>
          </div>
          <div class="ob-eyebrow">Scenes</div>
          <div class="ob-h1">Voice-controlled displays</div>
          <div class="ob-copy">Choose which image each frame shows, then hit <strong>Save Scene</strong>. Every scene becomes a real Home Assistant scene entity, so Alexa, Google Home, and Assist can activate it by name — all assigned images send at once.</div>
          <div class="ob-tip">💡 If a frame is asleep when a scene fires, its image queues and sends the moment the frame wakes.</div>
          <button class="ob-cta" id="ob-next">Got it →</button>
        </div>`;
      body.querySelector('#ob-next').addEventListener('click', () => this._obNext());
    }

    _renderObStorage(body) {
      const wizard = this._onboarding;
      const rows = [
        { id: 'local', name: 'Local Storage', desc: 'On this Home Assistant instance. No account needed.', badge: 'Recommended' },
        { id: 'google_drive', name: 'Google Drive', desc: 'Connect your Google account — photos stored in your Drive.' },
        { id: 'dropbox', name: 'Dropbox', desc: 'Link your Dropbox folder via access token.' },
      ];
      body.innerHTML = `
        <div class="ob-step">
          <div class="ob-illus" style="display:flex;gap:10px;padding:14px">
            <div style="width:76px;flex-shrink:0;background:#fff;border-radius:9px;padding:8px;box-shadow:0 1px 3px rgba(0,0,0,.06)">
              <div style="font-size:8px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:#9ca3af;margin-bottom:6px">Albums</div>
              <div style="padding:4px 6px;background:rgba(3,169,244,.08);border-radius:5px;border-left:2px solid #03a9f4;margin-bottom:3px"><div style="font-size:8px;font-weight:700;color:#03a9f4">All Photos</div></div>
              <div style="padding:4px 6px;border-radius:5px;margin-bottom:3px"><div style="font-size:8px;color:#6b7280">Artwork</div></div>
              <div style="padding:4px 6px;border-radius:5px;margin-bottom:3px"><div style="font-size:8px;color:#6b7280">Family</div></div>
              <div style="padding:4px 6px;border-radius:5px"><div style="font-size:8px;color:#6b7280">Landscapes</div></div>
            </div>
            <div style="flex:1;display:grid;grid-template-columns:repeat(4,1fr);gap:5px;align-content:start">
              <div style="border-radius:6px;aspect-ratio:1;background:linear-gradient(135deg,#f97316,#fbbf24)"></div>
              <div style="border-radius:6px;aspect-ratio:1;background:linear-gradient(135deg,#0ea5e9,#7dd3fc)"></div>
              <div style="border-radius:6px;aspect-ratio:1;background:linear-gradient(135deg,#8b5cf6,#c4b5fd)"></div>
              <div style="border-radius:6px;aspect-ratio:1;background:linear-gradient(135deg,#16a34a,#86efac)"></div>
              <div style="border-radius:6px;aspect-ratio:1;background:linear-gradient(135deg,#ef4444,#fb923c)"></div>
              <div style="border-radius:6px;aspect-ratio:1;background:linear-gradient(135deg,#0d9488,#5eead4)"></div>
              <div style="border-radius:6px;aspect-ratio:1;background:linear-gradient(135deg,#f59e0b,#fde68a)"></div>
              <div style="border-radius:6px;aspect-ratio:1;background:#f1f5f9;display:flex;align-items:center;justify-content:center">
                <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="#9ca3af" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
              </div>
            </div>
          </div>
          <div class="ob-eyebrow">Library &amp; Storage</div>
          <div class="ob-h1">Where should photos live?</div>
          <div class="ob-copy" style="margin-bottom:16px">Upload photos, crop them, and organize them into albums from the <strong>Library</strong> shelf on the dashboard. Pick where they're stored — you can change this later in ⚙ Settings.</div>
          <div class="ob-storage-rows">
            ${rows.map((r) => `
              <div class="ob-storage-row${wizard.storage === r.id ? ' selected' : ''}" data-backend="${r.id}">
                <div class="ob-radio">${wizard.storage === r.id ? '<div class="ob-radio-fill"></div>' : ''}</div>
                <div style="flex:1">
                  <div class="ob-storage-name">${r.name}</div>
                  <div class="ob-storage-desc">${r.desc}</div>
                </div>
                ${r.badge ? `<span class="ob-badge">${r.badge}</span>` : ''}
              </div>`).join('')}
          </div>
          <div class="backend-config" id="ob-backend-config"></div>
          <div class="feedback" id="ob-storage-fb"></div>
          <button class="ob-cta" id="ob-storage-continue">Save &amp; Continue →</button>
        </div>`;
      body.querySelectorAll('.ob-storage-row').forEach((row) => {
        row.addEventListener('click', () => {
          wizard.storage = row.dataset.backend;
          this._renderOnboardingStep();
        });
      });
      // The real backend picker, mounted inline: "✓ already active" for the
      // current backend, the token/OAuth connect forms for the others.
      this._renderBackendConfig(wizard.storage, body.querySelector('#ob-backend-config'));
      body.querySelector('#ob-storage-continue')
        .addEventListener('click', () => this._obStorageContinue());
    }

    async _obStorageContinue() {
      const wizard = this._onboarding;
      if (!wizard) return;
      if (wizard.storage === this._backend) { this._obNext(); return; }
      if (wizard.storage === 'local') {
        // Local needs no credentials -- switch right here, advance only if
        // it took (failure feedback lands in #ob-storage-fb).
        await this._switchBackend({ backend: 'local' });
        if (this._backend === 'local') this._obNext();
        return;
      }
      // Drive/Dropbox switch through their inline connect controls above;
      // until one succeeds there's no valid choice to save.
      const fb = this.shadowRoot.getElementById('ob-storage-fb');
      fb.className = 'feedback';
      fb.textContent = 'Finish connecting above first — or choose Local Storage. You can always switch later in Settings.';
      fb.style.display = 'block';
    }

    _renderObDone(body) {
      body.innerHTML = `
        <div class="ob-step centered">
          <div style="width:76px;height:76px;border-radius:50%;background:linear-gradient(145deg,#22c55e,#16a34a);display:flex;align-items:center;justify-content:center;margin:0 auto 24px;box-shadow:0 12px 32px rgba(34,197,94,.3)">
            <svg viewBox="0 0 24 24" width="38" height="38" fill="none" stroke="white" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>
          </div>
          <div style="font-size:30px;font-weight:800;color:#111827;letter-spacing:-.03em;margin-bottom:10px">You're all set! 🎉</div>
          <div style="font-size:15px;color:#6b7280;line-height:1.7;max-width:400px;margin:0 auto 24px">Your dashboard is ready. Here's a quick cheat sheet:</div>
          <div class="ob-cheat">
            <div>
              <div style="font-size:18px;margin-bottom:6px">🖼</div>
              <div style="font-size:12px;font-weight:700;color:#111827;margin-bottom:3px">Frames</div>
              <div style="font-size:11px;color:#6b7280;line-height:1.5">Hit <strong>＋ Add Frame</strong> — or watch for the discovery banner when a frame powers on</div>
            </div>
            <div>
              <div style="font-size:18px;margin-bottom:6px">🧱</div>
              <div style="font-size:12px;font-weight:700;color:#111827;margin-bottom:3px">Walls</div>
              <div style="font-size:11px;color:#6b7280;line-height:1.5">Use <strong>＋ New Wall</strong> to lay frames out just like your real wall</div>
            </div>
            <div>
              <div style="font-size:18px;margin-bottom:6px">🎙</div>
              <div style="font-size:12px;font-weight:700;color:#111827;margin-bottom:3px">Scenes</div>
              <div style="font-size:11px;color:#6b7280;line-height:1.5">Stage images → <strong>Save Scene</strong> → activate by voice</div>
            </div>
            <div>
              <div style="font-size:18px;margin-bottom:6px">📚</div>
              <div style="font-size:12px;font-weight:700;color:#111827;margin-bottom:3px">Library</div>
              <div style="font-size:11px;color:#6b7280;line-height:1.5">The <strong>Library</strong> shelf holds your uploads &amp; albums</div>
            </div>
          </div>
          <button class="ob-cta big" id="ob-finish">Go to Dashboard →</button>
        </div>`;
      body.querySelector('#ob-finish').addEventListener('click', () => this._finishOnboarding());
    }

    // Called from every add-frame completion path (manual flow, discovered
    // flow) -- surfaces the success on the Frames step if the wizard is
    // what started the add.
    _onboardingFrameAdded() {
      if (this._onboarding && this._onboarding.step === 2) {
        this._onboarding.framesAdded += 1;
        this._renderOnboardingStep();
      }
    }

    _finishOnboarding() {
      this._onboarding = null;
      this.shadowRoot.getElementById('onboarding-overlay').style.display = 'none';
      // Server-side and fire-and-forget: one completion (or skip) retires
      // the wizard for every admin on every browser.
      fetch('/api/digital_frames/onboarding', { method: 'POST', headers: this._authHeaders() })
        .catch((err) => console.warn('[fraimic-panel] could not save onboarding flag:', err));
    }

    // -----------------------------------------------------------------------
    // Library: toolbar wiring
    // -----------------------------------------------------------------------

    _wireLibraryToolbar() {
      const uploadBtn       = this.shadowRoot.getElementById('lib-upload-btn');
      const backBtn         = this.shadowRoot.getElementById('lib-back-btn');
      const artBackBtn      = this.shadowRoot.getElementById('art-back-btn');
      const albumCreateBtn  = this.shadowRoot.getElementById('album-create-btn');
      const discoverBtn     = this.shadowRoot.getElementById('lib-discover-btn');
      const selectToggleBtn = this.shadowRoot.getElementById('lib-select-toggle');
      const selectCancelBtn = this.shadowRoot.getElementById('lib-select-cancel');
      const selectDeleteBtn = this.shadowRoot.getElementById('lib-select-delete');
      const sortSelect      = this.shadowRoot.getElementById('lib-sort-select');

      if (uploadBtn) uploadBtn.addEventListener('click', () => this._openUploadModal());
      if (backBtn) backBtn.addEventListener('click', () => this._openAlbumFolders());
      if (artBackBtn) artBackBtn.addEventListener('click', () => this._openAlbumFolders());
      if (albumCreateBtn) albumCreateBtn.addEventListener('click', () => this._openAlbumCreateModal());
      if (discoverBtn) discoverBtn.addEventListener('click', () => this._discoverLibrary());
      if (selectToggleBtn) selectToggleBtn.addEventListener('click', () => this._setLibrarySelectMode(true));
      if (selectCancelBtn) selectCancelBtn.addEventListener('click', () => this._setLibrarySelectMode(false));
      if (selectDeleteBtn) selectDeleteBtn.addEventListener('click', () => this._deleteSelectedFromLibrary());
      if (sortSelect) {
        sortSelect.value = this._librarySort;
        sortSelect.addEventListener('change', async () => {
          this._librarySort = sortSelect.value;
          if (this._currentAlbum) await this._loadLibrary(this._currentAlbum);
          this._renderLibraryGrid();
        });
      }
    }

    // -----------------------------------------------------------------------
    // Library: multi-select delete
    // -----------------------------------------------------------------------

    _setLibrarySelectMode(on) {
      this._librarySelectMode = on;
      this._librarySelected = new Set();
      this._syncLibrarySelectUI();
      this._renderLibraryGrid();
    }

    _syncLibrarySelectUI() {
      const toolbar = this.shadowRoot.getElementById('lib-select-toolbar');
      const toggle  = this.shadowRoot.getElementById('lib-select-toggle');
      const count   = this.shadowRoot.getElementById('lib-select-count');
      const inAlbum = this._currentAlbum !== null;
      if (toolbar) toolbar.style.display = (inAlbum && this._librarySelectMode) ? 'flex' : 'none';
      if (toggle)  toggle.style.display  = (inAlbum && !this._librarySelectMode) ? '' : 'none';
      if (count)   count.textContent = `${this._librarySelected.size} selected`;
    }

    _toggleLibrarySelection(imageId, el) {
      if (this._librarySelected.has(imageId)) {
        this._librarySelected.delete(imageId);
        el.classList.remove('selected');
      } else {
        this._librarySelected.add(imageId);
        el.classList.add('selected');
      }
      this._syncLibrarySelectUI();
    }

    async _deleteSelectedFromLibrary() {
      const ids = [...this._librarySelected];
      if (!ids.length) return;
      if (!window.confirm(
        `Remove ${ids.length} photo${ids.length === 1 ? '' : 's'} from the library? This can't be undone.`
      )) return;

      const fb  = this.shadowRoot.getElementById('lib-fb');
      const btn = this.shadowRoot.getElementById('lib-select-delete');
      btn.disabled = true;

      // A small worker pool instead of one request per photo in sequence --
      // distinct-image deletes commute, and the backend serializes its own
      // manifest updates, so overlapping the HTTP round trips is safe.
      const failures = [];
      const queue = [...ids];
      const worker = async () => {
        for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
          try {
            const resp = await fetch(`/api/digital_frames/library/image/${id}`, {
              method: 'DELETE', headers: this._authHeaders(),
            });
            const result = await resp.json().catch(() => ({}));
            if (!resp.ok || !result.success) failures.push(id);
            else this._evictThumb(id);
          } catch (err) {
            failures.push(id);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, ids.length) }, worker));
      btn.disabled = false;

      await this._loadAlbums();
      if (this._currentAlbum) await this._loadLibrary(this._currentAlbum);
      this._librarySelectMode = false;
      this._librarySelected = new Set();
      this._renderLibrary();

      if (failures.length) {
        fb.className = 'feedback err';
        fb.textContent = `Deleted ${ids.length - failures.length} of ${ids.length} photos -- ${failures.length} failed.`;
        fb.style.display = 'block';
      }
    }

    // -----------------------------------------------------------------------
    // Library: backend settings
    // -----------------------------------------------------------------------

    async _loadBackendSettings() {
      let healthy = true;
      try {
        const resp = await fetch('/api/digital_frames/library/settings', { headers: this._authHeaders() });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const result = await resp.json();
        this._backend = result.backend || 'local';
        this._aiAutoTagging = result.ai_auto_tagging || false;
      } catch (err) {
        console.warn('[fraimic-panel] could not load library settings:', err);
        healthy = false;
      }
      const sel = this.shadowRoot.getElementById('backend-select');
      if (sel) sel.value = this._backend;
      const chk = this.shadowRoot.getElementById('ai-tagging-checkbox');
      if (chk) chk.checked = this._aiAutoTagging;
      this._renderBackendConfig(this._backend);
      this._syncDiscoverButton();
      return healthy;
    }

    // Only Dropbox can see files a user drops into its storage outside the
    // app -- Google Drive's drive.file OAuth scope deliberately can't see
    // anything it didn't create itself, and Local storage lives inside HA's
    // own config dir, not somewhere a user casually drops photos into.
    _syncDiscoverButton() {
      const btn = this.shadowRoot.getElementById('lib-discover-btn');
      if (btn) btn.style.display = this._backend === 'dropbox' ? '' : 'none';
    }

    async _discoverLibrary() {
      const fb  = this.shadowRoot.getElementById('lib-fb');
      const btn = this.shadowRoot.getElementById('lib-discover-btn');
      const prevText = btn.textContent;
      btn.disabled = true;
      btn.textContent = '⏳ Discovering…';

      try {
        const resp = await fetch('/api/digital_frames/library/discover', {
          method: 'POST', headers: this._authHeaders(),
        });
        const result = await resp.json().catch(() => ({}));
        if (!resp.ok || !result.success) {
          throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
        }

        await this._loadAlbums();
        if (this._currentAlbum) await this._loadLibrary(this._currentAlbum);
        this._renderLibrary();

        fb.className = 'feedback ok';
        fb.textContent = result.discovered
          ? `✓ Found ${result.discovered} new photo${result.discovered === 1 ? '' : 's'} -- generating previews in the background.`
          : '✓ Nothing new in the inbox folder.';
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Discover failed: ${err.message}`;
      }
      fb.style.display = 'block';
      btn.disabled = false;
      btn.textContent = prevText;
    }

    // container is overridable so the first-run wizard can mount the same
    // backend picker inline instead of in the Settings modal.
    _renderBackendConfig(selected, container = this.shadowRoot.getElementById('backend-config')) {
      if (!container) return;

      if (selected === 'local') {
        container.innerHTML = (this._backend === 'local')
          ? `<p class="muted">✓ Using local storage on this Home Assistant.</p>`
          : `<button class="btn-primary" id="backend-use-local" style="flex:0 0 auto">Use Local Storage</button>`;
        const btn = container.querySelector('#backend-use-local');
        if (btn) btn.addEventListener('click', () => this._switchBackend({ backend: 'local' }));
        return;
      }

      if (selected === 'dropbox') {
        if (this._backend === 'dropbox') {
          container.innerHTML = `<p class="muted">✓ Connected to Dropbox.</p>`;
          return;
        }
        container.innerHTML = `
          <div class="backend-form">
            <input type="password" id="dropbox-token" placeholder="Dropbox access token">
            <button class="btn-primary" id="dropbox-connect" style="flex:0 0 auto">Save &amp; Connect</button>
          </div>
          <p class="muted">Dropbox App Console → your app → Permissions tab → "Generated access token". Paste it here.</p>
        `;
        container.querySelector('#dropbox-connect').addEventListener('click', () => {
          const token = container.querySelector('#dropbox-token').value.trim();
          if (!token) return;
          this._switchBackend({ backend: 'dropbox', access_token: token });
        });
        return;
      }

      if (selected === 'google_drive') {
        if (this._backend === 'google_drive') {
          container.innerHTML = `<p class="muted">✓ Connected to Google Drive.</p>`;
          return;
        }
        container.innerHTML = `
          <div class="backend-form">
            <input type="text" id="gdrive-client-id" placeholder="OAuth Client ID">
            <input type="password" id="gdrive-client-secret" placeholder="OAuth Client Secret">
            <button class="btn-primary" id="gdrive-connect" style="flex:0 0 auto">Connect Google Drive</button>
          </div>
          <p class="muted" id="gdrive-hint">Loading redirect URI…</p>
        `;
        this._loadGoogleRedirectUri();
        container.querySelector('#gdrive-connect').addEventListener('click', () => this._connectGoogleDrive());
      }
    }

    // The backend picker renders both in the Settings modal and inline on
    // the onboarding wizard's storage step -- route its feedback to
    // whichever of the two is actually on screen.
    _settingsFb() {
      if (this._onboarding && this._onboarding.step === 5) {
        const el = this.shadowRoot.getElementById('ob-storage-fb');
        if (el) return el;
      }
      return this.shadowRoot.getElementById('settings-fb');
    }

    async _loadGoogleRedirectUri() {
      const hint = this.shadowRoot.getElementById('gdrive-hint');
      if (!hint) return;
      try {
        const resp = await fetch('/api/digital_frames/library/oauth/google/redirect_uri', { headers: this._authHeaders() });
        const result = await resp.json();
        if (result.redirect_uri) {
          hint.innerHTML = `In Google Cloud Console, create an OAuth Client ID (type: Web application) `
            + `and add this as an Authorized redirect URI, then enable the Google Drive API:<br>`
            + `<code>${this._esc(result.redirect_uri)}</code>`;
        } else {
          hint.textContent = 'Set an External URL under Settings → System → Network in Home Assistant first — Google needs a stable redirect URL.';
        }
      } catch (err) {
        hint.textContent = `Could not determine redirect URI: ${err.message}`;
      }
    }

    async _connectGoogleDrive() {
      const fb = this._settingsFb();
      const clientId     = this.shadowRoot.getElementById('gdrive-client-id').value.trim();
      const clientSecret = this.shadowRoot.getElementById('gdrive-client-secret').value.trim();
      if (!clientId || !clientSecret) return;

      try {
        const resp = await fetch('/api/digital_frames/library/oauth/google/start', {
          method: 'POST',
          headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ client_id: clientId, client_secret: clientSecret }),
        });
        const result = await resp.json().catch(() => ({}));
        if (resp.ok && result.auth_url) {
          window.open(result.auth_url, '_blank');
          fb.className = 'feedback ok';
          fb.textContent = 'Complete the Google sign-in in the new tab, then come back here and refresh.';
        } else {
          fb.className = 'feedback err';
          fb.textContent = result.message || 'Could not start Google authorization.';
        }
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Network error: ${err.message}`;
      }
      fb.style.display = 'block';
      setTimeout(() => { fb.style.display = 'none'; }, 8000);
    }

    async _toggleAiTagging(enabled) {
      const fb = this._settingsFb();
      try {
        const resp = await fetch('/api/digital_frames/library/settings', {
          method: 'POST',
          headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ ai_auto_tagging: enabled }),
        });
        const result = await resp.json().catch(() => ({}));
        if (resp.ok && result.success) {
          this._aiAutoTagging = result.ai_auto_tagging;
          fb.className = 'feedback ok';
          fb.textContent = `✓ AI Auto-tagging ${enabled ? 'enabled' : 'disabled'}`;
        } else {
          fb.className = 'feedback err';
          fb.textContent = result.message || resp.statusText || `HTTP ${resp.status}`;
          const chk = this.shadowRoot.getElementById('ai-tagging-checkbox');
          if (chk) chk.checked = !enabled;
        }
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Network error: ${err.message}`;
        const chk = this.shadowRoot.getElementById('ai-tagging-checkbox');
        if (chk) chk.checked = !enabled;
      }
      fb.style.display = 'block';
      setTimeout(() => { fb.style.display = 'none'; }, 6000);
    }

    async _switchBackend(settings) {
      const fb = this._settingsFb();
      try {
        const resp = await fetch('/api/digital_frames/library/settings', {
          method: 'POST',
          headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify(settings),
        });
        const result = await resp.json().catch(() => ({}));

        if (resp.ok && result.success) {
          this._backend = result.backend;
          fb.className = 'feedback ok';
          fb.textContent = `✓ Storage set to ${result.backend.replace('_', ' ')}`;
          if (this._onboarding && this._onboarding.step === 5) {
            // Inline connect on the wizard's storage step succeeded --
            // re-render it so the picker shows "✓ connected".
            this._onboarding.storage = this._backend;
            this._renderOnboardingStep();
          } else {
            const sel = this.shadowRoot.getElementById('backend-select');
            this._renderBackendConfig(sel ? sel.value : this._backend);
          }
          this._syncDiscoverButton();
          this._currentAlbum = null;
          await this._loadAlbums();
          this._renderLibrary();
        } else {
          fb.className = 'feedback err';
          fb.textContent = result.message || resp.statusText || `HTTP ${resp.status}`;
        }
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Network error: ${err.message}`;
      }
      fb.style.display = 'block';
      setTimeout(() => { fb.style.display = 'none'; }, 6000);
    }

    // -----------------------------------------------------------------------
    // Library: list + render
    // -----------------------------------------------------------------------

    async _loadLibrary(album, token) {
      // token lets a caller (e.g. _openAlbum) share one staleness token
      // across its own await sequence; a plain refresh call mints its own.
      // Whichever call is *most recent* against this._libraryLoadToken wins
      // and commits its result -- an older, slower call silently no-ops
      // instead of overwriting newer data with stale data (or vice versa),
      // which used to let _currentAlbum end up naming a different album
      // than this._library actually contains after two quick album switches.
      const myToken = token !== undefined ? token : (this._libraryLoadToken = (this._libraryLoadToken || 0) + 1);
      try {
        const params = [`sort=${encodeURIComponent(this._librarySort)}`];
        if (album) params.push(`album=${encodeURIComponent(album)}`);
        const url = `/api/digital_frames/library/list?${params.join('&')}`;
        const resp = await fetch(url, { headers: this._authHeaders() });
        const result = await resp.json();
        if (myToken !== this._libraryLoadToken) return;
        this._library = result.images || [];
        if (result.backend) this._backend = result.backend;
      } catch (err) {
        if (myToken !== this._libraryLoadToken) return;
        console.error('[fraimic-panel] library load failed:', err);
        this._library = [];
      }
    }

    async _loadAlbums() {
      try {
        const resp = await fetch('/api/digital_frames/library/albums', { headers: this._authHeaders() });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const result = await resp.json();
        this._albums = result.albums || [];
        return true;
      } catch (err) {
        console.error('[fraimic-panel] albums load failed:', err);
        this._albums = [];
        return false;
      }
    }

    _openAlbumFolders() {
      this._currentAlbum = null;
      this._renderLibrary();
    }

    async _openAlbum(name) {
      const token = (this._libraryLoadToken = (this._libraryLoadToken || 0) + 1);
      await this._loadLibrary(name, token);
      if (token !== this._libraryLoadToken) return; // superseded by a newer open/refresh
      this._currentAlbum = name;
      this._renderLibrary();
    }

    _getLibraryElements() {
      const isArt = this._activeTab === 'art_gallery';
      return {
        grid: this.shadowRoot.getElementById(isArt ? 'art-grid' : 'lib-grid'),
        breadcrumb: this.shadowRoot.getElementById(isArt ? 'art-breadcrumb' : 'lib-breadcrumb'),
        title: this.shadowRoot.getElementById(isArt ? 'art-breadcrumb-title' : 'lib-breadcrumb-title'),
        fb: this.shadowRoot.getElementById(isArt ? 'art-fb' : 'lib-fb'),
      };
    }

    _renderLibrary() {
      const el = this._getLibraryElements();
      const albumCreateBtn = this.shadowRoot.getElementById('album-create-btn');

      if (this._currentAlbum === null) {
        if (el.breadcrumb) el.breadcrumb.style.display = 'none';
        if (albumCreateBtn) albumCreateBtn.style.display = (this._activeTab === 'my_gallery') ? '' : 'none';
        this._librarySelectMode = false;
        this._librarySelected = new Set();
        this._syncLibrarySelectUI();
        this._renderAlbumFolders();
        return;
      }

      if (el.breadcrumb) el.breadcrumb.style.display = 'flex';
      if (albumCreateBtn) albumCreateBtn.style.display = 'none';
      if (el.title) el.title.textContent = `📁 ${this._currentAlbum}`;
      this._syncLibrarySelectUI();
      this._renderLibraryGrid();
    }

    _renderAlbumFolders() {
      const el = this._getLibraryElements();
      const grid = el.grid;
      if (!grid) return;

      const isArt = this._activeTab === 'art_gallery';

      if (isArt) {
        const addonAlbumNames = new Set(
          (this._scenePacks || []).filter(p => p.installed).map(p => p.name)
        );
        const addonAlbums = this._albums.filter(a => addonAlbumNames.has(a.name));

        grid.innerHTML = '';
        if (addonAlbums.length) {
          for (const album of addonAlbums) grid.appendChild(this._buildAlbumTile(album));
        } else {
          grid.innerHTML = `
            <div class="empty">
              <div class="empty-icon">🧩</div>
              <h2>No expansions installed</h2>
              <p>For content, check out the <a href="#" id="go-to-expansions-link" style="color:var(--primary-color);text-decoration:underline">Expansion Packs</a> tab.</p>
            </div>
          `;
          const link = grid.querySelector('#go-to-expansions-link');
          if (link) {
            link.addEventListener('click', (e) => {
              e.preventDefault();
              this._setTab('expansion_packs');
            });
          }
        }
      } else {
        const totalPhotos = this._albums.reduce((sum, a) => sum + a.count, 0);
        if (!totalPhotos) {
          grid.innerHTML = `
            <div class="empty">
              <div class="empty-icon">▤</div>
              <h2>Library is empty</h2>
              <p>Upload photos above to add them to the shared library. They're converted
                 once per frame resolution and reused by every frame that matches —
                 no need to re-upload per frame.</p>
            </div>
          `;
          return;
        }

        const addonAlbumNames = new Set(
          (this._scenePacks || []).filter(p => p.installed).map(p => p.name)
        );
        const userAlbums = this._albums.filter(a => !addonAlbumNames.has(a.name));

        grid.innerHTML = '';
        grid.appendChild(this._buildSectionHeader('👤 Your Albums'));
        if (userAlbums.length) {
          for (const album of userAlbums) grid.appendChild(this._buildAlbumTile(album));
        } else {
          grid.appendChild(this._buildSectionEmpty('📁', 'No albums yet', 'Upload a photo to create one.'));
        }
      }
    }

    _buildAlbumTile(album) {
      const el = document.createElement('div');
      el.className = 'card album-tile';
      const sid = this._sid(album.name);
      const isDefault = album.name === DEFAULT_ALBUM;

      const meuralPush =
        this._meuralFramesWithCloud().length && album.count > 0
          ? `<button class="btn-ghost" id="album-meural-${sid}" title="Upload album to Meural cloud and play with rotation">🖼 Meural</button>`
          : '';

      el.innerHTML = `
        <div class="lib-thumb" id="album-thumb-${sid}">
          <div style="font-size:32px;text-align:center;padding:30px 0">📁</div>
        </div>
        <div class="album-name">${this._esc(album.name)}</div>
        <div class="album-count">${album.count} photo${album.count === 1 ? '' : 's'}</div>
        <div class="album-tile-actions">
          ${meuralPush}
          ${isDefault ? '' : `
            <button class="btn-ghost" id="album-rename-${sid}">✎ Rename</button>
            <button class="btn-ghost" id="album-delete-${sid}">🗑 Delete</button>
          `}
        </div>
      `;

      if (album.cover_image_id) {
        this._loadThumbnail(album.cover_image_id, el.querySelector(`#album-thumb-${sid}`));
      }

      const open = () => this._openAlbum(album.name);
      el.querySelector(`#album-thumb-${sid}`).addEventListener('click', open);
      el.querySelector('.album-name').addEventListener('click', open);

      const meuralBtn = el.querySelector(`#album-meural-${sid}`);
      if (meuralBtn) {
        meuralBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this._pushAlbumToMeural(album.name);
        });
      }
      const renameBtn = el.querySelector(`#album-rename-${sid}`);
      if (renameBtn) renameBtn.addEventListener('click', e => { e.stopPropagation(); this._renameAlbum(album.name); });
      const deleteBtn = el.querySelector(`#album-delete-${sid}`);
      if (deleteBtn) deleteBtn.addEventListener('click', e => { e.stopPropagation(); this._deleteAlbum(album.name); });

      return el;
    }

    async _renameAlbum(oldName) {
      const newName = window.prompt(`Rename album "${oldName}" to:`, oldName);
      if (!newName || !newName.trim() || newName.trim() === oldName) return;

      const fb = this.shadowRoot.getElementById('lib-fb');
      try {
        const resp = await fetch('/api/digital_frames/library/albums', {
          method: 'POST',
          headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ old_name: oldName, new_name: newName.trim() }),
        });
        const result = await resp.json().catch(() => ({}));
        if (resp.ok && result.success) {
          await this._loadAlbums();
          this._renderLibrary();
          return;
        }
        fb.className = 'feedback err';
        fb.textContent = `Rename failed: ${result.message || resp.statusText || resp.status}`;
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Network error: ${err.message}`;
      }
      fb.style.display = 'block';
    }

    async _deleteAlbum(name) {
      if (!window.confirm(
        `Delete album "${name}"? Photos in it aren't deleted — they'll just no longer be tagged with this album.`
      )) return;

      const fb = this.shadowRoot.getElementById('lib-fb');
      try {
        const resp = await fetch('/api/digital_frames/library/albums', {
          method: 'DELETE',
          headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ name }),
        });
        const result = await resp.json().catch(() => ({}));
        if (resp.ok && result.success) {
          await this._loadAlbums();
          this._renderLibrary();
          return;
        }
        fb.className = 'feedback err';
        fb.textContent = `Delete failed: ${result.message || resp.statusText || resp.status}`;
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Network error: ${err.message}`;
      }
      fb.style.display = 'block';
    }

    _renderLibraryGrid() {
      const el = this._getLibraryElements();
      const grid = el.grid;
      if (!grid) return;

      if (!this._library.length) {
        grid.innerHTML = `
          <div class="empty">
            <div class="empty-icon">▤</div>
            <h2>No photos in "${this._esc(this._currentAlbum)}" yet</h2>
            <p>Upload photos into this album, or use "＋ Add to Album" on an existing photo.</p>
          </div>
        `;
        return;
      }

      grid.innerHTML = '';
      for (const image of this._library) {
        grid.appendChild(this._buildLibraryCard(image));
      }
    }

    _buildLibraryCard(image) {
      const el  = document.createElement('div');
      const sid = this._sid(image.image_id);

      if (this._librarySelectMode) {
        el.className = 'card lib-card selectable';
        el.classList.toggle('selected', this._librarySelected.has(image.image_id));
        el.innerHTML = `
          <div class="lib-thumb" id="thumb-${sid}">
            <div style="font-size:32px;text-align:center;padding:30px 0">🖼</div>
            <div class="lib-select-check">✓</div>
          </div>
          <div class="preview-name">${this._esc(image.filename)}</div>
        `;
        this._loadThumbnail(image.image_id, el.querySelector(`#thumb-${sid}`));
        el.addEventListener('click', () => this._toggleLibrarySelection(image.image_id, el));
        return el;
      }

      el.className = 'card lib-card';
      const lock = image.orientation_lock || 'unlocked';
      const frameOptions = this._frames.map(f => {
        let isMismatched = false;
        if (lock === 'portrait' && f.orientation === 'landscape') isMismatched = true;
        if (lock === 'landscape' && f.orientation === 'portrait') isMismatched = true;
        const mismatchLabel = isMismatched ? ' (Incompatible)' : '';
        return `<option value="${this._esc(f.entityId)}" ${isMismatched ? 'disabled style="color:var(--secondary-text-color);opacity:0.5"' : ''}>${this._esc(f.title)}${mismatchLabel}</option>`;
      }).join('');

      el.innerHTML = `
        <div class="lib-thumb" id="thumb-${sid}">
          <div style="font-size:32px;text-align:center;padding:30px 0">🖼</div>
        </div>
        <div class="preview-name">${this._esc(image.filename)}</div>
        ${image.orientation_lock && image.orientation_lock !== 'unlocked' ? `<div class="preview-lock" style="font-size:11px;color:#d97706;font-weight:bold;margin-top:2px">${image.orientation_lock === 'portrait' ? '📱 Portrait Only' : '🖥️ Landscape Only'}</div>` : ''}
        ${image.voice_name ? `<div class="preview-voice" style="font-size:11px;color:#10b981;font-weight:bold;margin-top:2px">🗣 "${this._esc(image.voice_name)}"</div>` : ''}
        ${image.tags && image.tags.length ? `<div class="preview-tags" style="font-size:11px;color:#3b82f6;margin-top:2px;display:flex;flex-wrap:wrap;gap:4px">${image.tags.map(t => `<span style="background:rgba(59,130,246,0.1);padding:1px 4px;border-radius:3px">#${this._esc(t)}</span>`).join('')}</div>` : ''}
        <div class="btns" style="margin-top:10px">
          <select id="frame-select-${sid}" ${this._frames.length ? '' : 'disabled'}>
            ${this._frames.length ? '<option value="">Select a Frame</option>' : ''}
            ${frameOptions || '<option>No frames available</option>'}
          </select>
          <button class="btn-primary" id="lib-send-${sid}" ${this._frames.length ? '' : 'disabled'}>⬆ Send</button>
        </div>
        <div class="btns">
          <button class="btn-ghost" id="lib-album-${sid}" title="Add to album">🏷 Album</button>
          <button class="btn-ghost" id="lib-voice-${sid}" title="Set voice name">🗣 Voice Name</button>
        </div>
        <div class="btns">
          <button class="btn-ghost" id="lib-tags-${sid}" title="Edit tags">🏷 Tags</button>
          <button class="btn-ghost" id="lib-delete-${sid}" title="Remove from library">🗑 Delete</button>
        </div>
        <div class="feedback" id="lib-card-fb-${sid}"></div>
      `;

      this._loadThumbnail(image.image_id, el.querySelector(`#thumb-${sid}`));

      el.querySelector(`#thumb-${sid}`).addEventListener('click', () => {
        this._openEditor(image);
      });
      const previewNameEl = el.querySelector('.preview-name');
      if (previewNameEl) {
        previewNameEl.addEventListener('click', () => this._openEditor(image));
      }

      el.querySelector(`#lib-voice-${sid}`).addEventListener('click', () => {
        this._openVoicePicker(image);
      });

      el.querySelector(`#lib-tags-${sid}`).addEventListener('click', () => {
        this._openTagsPicker(image);
      });

      el.querySelector(`#lib-send-${sid}`).addEventListener('click', () => {
        const entityId = el.querySelector(`#frame-select-${sid}`).value;
        if (!entityId) {
          const fb = el.querySelector(`#lib-card-fb-${sid}`);
          fb.className = 'feedback err';
          fb.textContent = 'Choose a frame first.';
          fb.style.display = 'block';
          return;
        }
        this._sendFromLibrary(image.image_id, entityId, el, sid);
      });

      el.querySelector(`#lib-album-${sid}`).addEventListener('click', () => {
        this._openAlbumPicker(image);
      });

      el.querySelector(`#lib-delete-${sid}`).addEventListener('click', () => {
        this._deleteFromLibrary(image.image_id);
      });

      return el;
    }

    // Paints the small server-side thumbnail (?thumb=) into `container`.
    // Cached hits paint synchronously -- callers (and the wall regression
    // test) rely on an unchanged tile keeping its blob URL across renders.
    // Uncached tiles are handed to the IntersectionObserver and only fetch
    // once they come near the viewport, via the concurrency-capped queue.
    _loadThumbnail(imageId, container) {
      const cached = this._thumbUrls[imageId];
      if (cached) {
        container.innerHTML = `<img src="${cached}" alt="">`;
        return;
      }
      container._fraimicThumbId = imageId;
      if (this._thumbObserver) {
        this._thumbObserver.observe(container);
      } else {
        // No IntersectionObserver (ancient WebView) -- load eagerly.
        this._enqueueThumbFetch(imageId, container);
      }
    }

    _loadDeckThumbnail(imageId, container) {
      const cached = this._thumbUrls[imageId];
      if (cached) {
        container.innerHTML = `<img src="${cached}" alt="">`;
        return;
      }
      this._enqueueThumbFetch(imageId, container);
    }

    _enqueueThumbFetch(imageId, container) {
      this._thumbQueue.push({ imageId, container });
      this._pumpThumbQueue();
    }

    _pumpThumbQueue() {
      const MAX_CONCURRENT = 6;
      while (this._thumbActive < MAX_CONCURRENT && this._thumbQueue.length) {
        const { imageId, container } = this._thumbQueue.shift();
        this._thumbActive++;
        this._fetchThumb(imageId, container);
      }
    }

    async _fetchThumb(imageId, container) {
      try {
        // May have landed while this tile sat in the queue (same image on
        // another tile, or the grid re-rendered a cached image).
        const cached = this._thumbUrls[imageId];
        if (cached) {
          container.innerHTML = `<img src="${cached}" alt="">`;
          return;
        }
        if (!this._thumbFetches[imageId]) {
          this._thumbFetches[imageId] = (async () => {
            const resp = await fetch(`/api/digital_frames/library/image/${imageId}?thumb=480`, {
              headers: this._authHeaders(),
              signal: this._abort.signal,
            });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const blob = await resp.blob();
            // The panel may have been disposed (navigated away) while the
            // network round trip was in flight -- the abort signal above
            // only catches that during fetch() itself; this closes the
            // remaining gap between the response landing and creating the
            // blob URL, so a leaked, never-revocable URL isn't created on
            // an object _dispose() already cleaned up.
            if (this._disposed) return null;
            const url  = URL.createObjectURL(blob);
            this._thumbUrls[imageId] = url;
            return url;
          })();
        }
        const url = await this._thumbFetches[imageId];
        if (!url || this._disposed) return;
        container.innerHTML = `<img src="${url}" alt="">`;
      } catch (err) {
        delete this._thumbFetches[imageId]; // allow a later retry
        console.warn('[fraimic-panel] thumbnail load failed:', err);
      } finally {
        this._thumbActive--;
        this._pumpThumbQueue();
      }
    }

    // Drop a deleted image's thumbnail so the blob memory is released --
    // the shared cache is otherwise kept for the panel's lifetime.
    _evictThumb(imageId) {
      const url = this._thumbUrls[imageId];
      if (url) URL.revokeObjectURL(url);
      delete this._thumbUrls[imageId];
      delete this._thumbFetches[imageId];
    }

    // Same authenticated-fetch -> blob-URL -> cached-<img> pattern as
    // _loadThumbnail, but for a frame's own last-sent-image endpoint
    // (/frame/{entry_id}/thumbnail -- coordinator.last_thumbnail, keyed by
    // entry_id, not a library image_id; a wallpaper/crop send or a raw
    // upload often has no library image_id behind it at all). Cache key is
    // prefixed so it can never collide with a real image_id in the same
    // _thumbUrls/_thumbFetches maps _loadThumbnail uses.
    //
    // Real bug this replaced: three call sites used a plain
    // `<img src="/api/digital_frames/frame/.../thumbnail">` directly.
    // That view requires the Bearer auth header HA's frontend uses for
    // every /api/ call -- an <img> tag has no way to attach a header, so
    // the request always ran unauthenticated and 401'd. The wire bytes a
    // wallpaper send produced were correct (proven live, hashing the
    // endpoint's response before/after a real send) -- the browser could
    // just never actually display them here, which is exactly what "the
    // frame's thumbnail isn't showing/saved after a send" looks like from
    // the outside.
    _loadFrameThumbnail(entryId, container) {
      const cacheKey = `frame:${entryId}`;
      const cached = this._thumbUrls[cacheKey];
      if (cached) {
        container.innerHTML = `<img src="${cached}" alt="">`;
        return;
      }
      (async () => {
        try {
          if (!this._thumbFetches[cacheKey]) {
            this._thumbFetches[cacheKey] = (async () => {
              const resp = await fetch(`/api/digital_frames/frame/${encodeURIComponent(entryId)}/thumbnail`, {
                headers: this._authHeaders(),
                signal: this._abort.signal,
              });
              if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
              const blob = await resp.blob();
              // Same disposal race _fetchThumb guards against -- panel may
              // have navigated away mid-fetch.
              if (this._disposed) return null;
              const url = URL.createObjectURL(blob);
              this._thumbUrls[cacheKey] = url;
              return url;
            })();
          }
          const url = await this._thumbFetches[cacheKey];
          if (!url || this._disposed) return;
          container.innerHTML = `<img src="${url}" alt="">`;
        } catch (err) {
          delete this._thumbFetches[cacheKey]; // allow a later retry
          console.warn('[fraimic-panel] frame thumbnail load failed:', err);
        }
      })();
    }

    // -----------------------------------------------------------------------
    // Library: delete
    // -----------------------------------------------------------------------

    async _deleteFromLibrary(imageId) {
      const fb = this.shadowRoot.getElementById('lib-fb');
      try {
        const resp = await fetch(`/api/digital_frames/library/image/${imageId}`, {
          method: 'DELETE', headers: this._authHeaders(),
        });
        const result = await resp.json().catch(() => ({}));
        if (resp.ok && result.success) {
          this._evictThumb(imageId);
          await this._loadAlbums();
          if (this._currentAlbum) await this._loadLibrary(this._currentAlbum);
          this._renderLibrary();
        } else {
          fb.className = 'feedback err';
          fb.textContent = `Delete failed: ${result.message || resp.statusText || resp.status}`;
          fb.style.display = 'block';
        }
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Network error: ${err.message}`;
        fb.style.display = 'block';
      }
    }

    // -----------------------------------------------------------------------
    // Library: upload
    // -----------------------------------------------------------------------

    _wireUploadModal() {
      const filesInput  = this.shadowRoot.getElementById('upload-modal-files');
      const albumSelect = this.shadowRoot.getElementById('upload-modal-album');
      const newAlbumRow = this.shadowRoot.getElementById('upload-modal-new-album-row');

      // Root cause of "files select but never attach" in the HA Android
      // companion app: Android WebView's stock file-chooser result parsing
      // (FileChooserParams.parseResult) returns null for picker results
      // delivered via clipData -- and multi-select pickers reply via
      // clipData even when the user picks a SINGLE photo. With `multiple`
      // set, the page therefore never receives any files at all. Mobile
      // Chrome parses clipData fine (uploads work in a phone browser), so
      // only the companion app's WebView needs single-select mode. Picks
      // accumulate in _uploadPendingFiles instead, so multi-photo uploads
      // still work -- tap the picker once per photo.
      const ua = navigator.userAgent || '';
      this._singleFilePicks = ua.includes('Home Assistant') && ua.includes('Android');
      if (this._singleFilePicks) filesInput.removeAttribute('multiple');

      this._uploadPendingFiles = [];
      const captureFiles = () => {
        if (filesInput.files && filesInput.files.length) {
          for (const f of Array.from(filesInput.files)) {
            const dup = this._uploadPendingFiles.some(p =>
              p.name === f.name && p.size === f.size && p.lastModified === f.lastModified);
            if (!dup) this._uploadPendingFiles.push(f);
          }
          // Clear the native input so picking again (even the same photo)
          // fires a fresh change event -- the File objects captured above
          // stay alive in _uploadPendingFiles regardless.
          filesInput.value = '';
        }
        this._renderUploadFileSummary();
      };
      filesInput.addEventListener('change', captureFiles);
      filesInput.addEventListener('input', captureFiles);
      // Last-resort sweep for WebViews that fire neither event on return
      // from the picker: re-check the input whenever the page regains focus
      // or becomes visible again (Android fires visibilitychange, not
      // window focus, when returning from the picker activity). Kept as
      // instance fields and registered via _addGlobalListeners so the
      // element lifecycle can detach/re-attach them.
      this._sweepUploadInput = () => {
        const overlay = this.shadowRoot.getElementById('upload-modal-overlay');
        if (overlay && overlay.style.display !== 'none' && overlay.style.display !== '') captureFiles();
      };
      this._onDocVisibility = () => {
        if (!document.hidden) this._sweepUploadInput();
      };

      albumSelect.addEventListener('change', () => {
        newAlbumRow.style.display = albumSelect.value === '' ? 'block' : 'none';
      });

      this.shadowRoot.getElementById('upload-modal-cancel').addEventListener('click', () => this._closeUploadModal());
      this.shadowRoot.getElementById('upload-modal-submit').addEventListener('click', () => this._submitUpload());
    }

    _renderUploadFileSummary() {
      const el = this.shadowRoot.getElementById('upload-modal-file-summary');
      const n = (this._uploadPendingFiles || []).length;
      if (!n) {
        el.textContent = 'No files selected';
        return;
      }
      // Filenames are user data -- keep them out of innerHTML entirely.
      const hint = this._singleFilePicks ? ' · pick again to add more' : '';
      el.innerHTML = `<span></span>${hint} · <a href="#" id="upload-modal-clear-files">clear</a>`;
      el.querySelector('span').textContent = `${n} file${n === 1 ? '' : 's'} selected`;
      el.querySelector('#upload-modal-clear-files').addEventListener('click', (e) => {
        e.preventDefault();
        this._uploadPendingFiles = [];
        this.shadowRoot.getElementById('upload-modal-files').value = '';
        this._renderUploadFileSummary();
      });
    }

    _openUploadModal() {
      const overlay      = this.shadowRoot.getElementById('upload-modal-overlay');
      const filesInput    = this.shadowRoot.getElementById('upload-modal-files');
      const albumSelect   = this.shadowRoot.getElementById('upload-modal-album');
      const newAlbumRow   = this.shadowRoot.getElementById('upload-modal-new-album-row');
      const newAlbumInput = this.shadowRoot.getElementById('upload-modal-new-album');
      const fb            = this.shadowRoot.getElementById('upload-modal-fb');

      filesInput.value = '';
      this._uploadPendingFiles = [];
      this._renderUploadFileSummary();
      newAlbumInput.value = '';
      fb.style.display = 'none';

      // Real album names are never empty (server-side normalization strips
      // blanks), so '' is a safe sentinel that can't collide with a
      // user-created album literally named e.g. "__new__".
      albumSelect.innerHTML = this._albums.map(a =>
        `<option value="${this._esc(a.name)}">${this._esc(a.name)}</option>`
      ).join('') + `<option value="">＋ New album…</option>`;

      // Default to whichever album is currently open, otherwise the default album.
      const preferred = this._currentAlbum || DEFAULT_ALBUM;
      if ([...albumSelect.options].some(o => o.value === preferred)) {
        albumSelect.value = preferred;
      }
      newAlbumRow.style.display = albumSelect.value === '' ? 'block' : 'none';

      overlay.style.display = 'flex';
    }

    _closeUploadModal() {
      this.shadowRoot.getElementById('upload-modal-overlay').style.display = 'none';
      this._uploadPendingFiles = [];
    }

    async _submitUpload() {
      const filesInput    = this.shadowRoot.getElementById('upload-modal-files');
      const albumSelect   = this.shadowRoot.getElementById('upload-modal-album');
      const newAlbumInput = this.shadowRoot.getElementById('upload-modal-new-album');
      const fb            = this.shadowRoot.getElementById('upload-modal-fb');
      const submitBtn     = this.shadowRoot.getElementById('upload-modal-submit');

      // Prefer the selection captured at pick time (see _wireUploadModal --
      // some mobile WebViews clear input.files by the time Upload is hit),
      // falling back to whatever the input holds right now.
      let files = this._uploadPendingFiles && this._uploadPendingFiles.length
        ? this._uploadPendingFiles
        : (filesInput.files ? Array.from(filesInput.files) : []);
      if (!files.length) {
        fb.className = 'feedback err';
        fb.textContent = 'Choose at least one photo.';
        fb.style.display = 'block';
        return;
      }

      const isNew = albumSelect.value === '';
      const newAlbumName = newAlbumInput.value.trim();
      if (isNew && !newAlbumName) {
        fb.className = 'feedback err';
        fb.textContent = 'Enter a name for the new album.';
        fb.style.display = 'block';
        return;
      }

      const form = new FormData();
      for (const file of files) form.append('image', file);
      if (isNew) form.append('new_album', newAlbumName);
      else form.append('album', albumSelect.value);

      submitBtn.disabled = true;
      submitBtn.textContent = '⏳ Uploading…';
      fb.style.display = 'none';

      try {
        const resp = await fetch('/api/digital_frames/library/upload', {
          method: 'POST', headers: this._authHeaders(), body: form,
        });
        const result = await resp.json().catch(() => ({}));
        const uploaded = (result.images || []).length;
        const errors   = result.errors || [];

        // Refresh as soon as anything landed -- a later file failing
        // shouldn't hide the ones that already succeeded.
        if (uploaded) {
          await this._loadAlbums();
          if (this._currentAlbum) await this._loadLibrary(this._currentAlbum);
          this._renderLibrary();
        }

        if (resp.ok && result.success && !errors.length) {
          this._closeUploadModal();
        } else if (uploaded) {
          filesInput.value = '';
          this._uploadPendingFiles = [];
          this._renderUploadFileSummary();
          fb.className = 'feedback err';
          fb.textContent = `Uploaded ${uploaded} of ${uploaded + errors.length} — `
            + `failed: ${errors.map(e => e.filename).join(', ')}`;
          fb.style.display = 'block';
        } else {
          fb.className = 'feedback err';
          fb.textContent = `Upload failed: ${(errors[0] && errors[0].message) || result.message || resp.statusText || resp.status}`;
          fb.style.display = 'block';
        }
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Network error: ${err.message}`;
        fb.style.display = 'block';
      }

      submitBtn.disabled = false;
      submitBtn.textContent = '⬆ Upload';
    }

    // -----------------------------------------------------------------------
    // Library: send to frame
    // -----------------------------------------------------------------------

    async _sendFromLibrary(imageId, entityId, el, sid) {
      const btn = el.querySelector(`#lib-send-${sid}`);
      const fb  = el.querySelector(`#lib-card-fb-${sid}`);
      const prevText = btn.textContent;
      btn.disabled = true;
      btn.textContent = '⏳ Sending…';

      const image = (this._library || []).find(img => img.image_id === imageId);
      const frame = (this._frames || []).find((f) => f.entityId === entityId);
      const lock = (image && image.orientation_lock) || 'unlocked';
      if (frame && lock !== 'unlocked') {
        let isMismatched = false;
        if (lock === 'portrait' && frame.orientation === 'landscape') isMismatched = true;
        if (lock === 'landscape' && frame.orientation === 'portrait') isMismatched = true;
        if (isMismatched) {
          fb.className = 'feedback err';
          fb.textContent = `Failed: Image is locked to ${lock} screens.`;
          fb.style.display = 'block';
          btn.disabled = false;
          btn.textContent = prevText;
          setTimeout(() => { fb.style.display = 'none'; }, 4000);
          return;
        }
      }

      const form = new FormData();
      if (frame && frame.entryId) form.append('entry_id', frame.entryId);
      if (entityId) form.append('entity_id', entityId);
      form.append('image_id', imageId);
      if (this._packerOverride) form.append('packer', this._packerOverride);

      try {
        const resp = await fetch('/api/digital_frames/library/send', {
          method: 'POST', headers: this._authHeaders(), body: form,
        });
        const result = await resp.json().catch(() => ({}));

        if (resp.ok && result.success) {
          fb.className = 'feedback ok';
          fb.textContent = result.packer ? `✓ Sent! (packer: ${result.packer})` : '✓ Sent!';
          if (frame) this._clearFrameOnDeck(frame);
          if (frame && imageId) frame.lastImageId = imageId;
          this._renderFrames();
        } else if (result.queued) {
          fb.className = 'feedback ok';
          fb.textContent = `⏳ Frame is asleep — image is on deck; will send when it wakes.${frame ? this._wakeHint(frame) : ''}`;
          if (frame) this._markFrameOnDeck(frame, imageId);
          this._renderFrames();
        } else {
          fb.className = 'feedback err';
          fb.textContent = `Failed: ${result.message || resp.statusText || resp.status}`;
        }
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Network error: ${err.message}`;
      }
      fb.style.display = 'block';

      btn.disabled = false;
      btn.textContent = prevText;
      setTimeout(() => { fb.style.display = 'none'; }, 4000);
    }

    // -----------------------------------------------------------------------
    // Packer A/B test modal (hidden -- only reachable via /fraimic?packtest)
    // -----------------------------------------------------------------------

    _wirePackTest() {
      this.shadowRoot.getElementById('packtest-close').addEventListener('click', () => {
        this.shadowRoot.getElementById('packtest-overlay').style.display = 'none';
      });
      this.shadowRoot.getElementById('packtest-album').addEventListener('change', () => this._loadPackTestImages());
      this.shadowRoot.getElementById('packtest-go').addEventListener('click', () => this._runPackTest());
    }

    async _openPackTestModal() {
      const overlay     = this.shadowRoot.getElementById('packtest-overlay');
      const albumSelect = this.shadowRoot.getElementById('packtest-album');
      const selA        = this.shadowRoot.getElementById('packtest-frame-a');
      const selB        = this.shadowRoot.getElementById('packtest-frame-b');
      const fb          = this.shadowRoot.getElementById('packtest-fb');

      fb.style.display = 'none';
      this.shadowRoot.getElementById('packtest-log').textContent = '';

      const frameOptions = this._frames.map(f =>
        `<option value="${this._esc(f.entityId)}">${this._esc(f.title)}</option>`
      ).join('');
      selA.innerHTML = frameOptions;
      selB.innerHTML = frameOptions;
      // Default to two different frames -- ideally the same model side by
      // side, but any second frame beats defaulting both to the same one.
      if (this._frames.length > 1) selB.selectedIndex = 1;

      if (!this._albums || !this._albums.length) await this._loadAlbums();
      albumSelect.innerHTML = '<option value="">All Photos</option>' +
        this._albums.map(a => `<option value="${this._esc(a.name)}">${this._esc(a.name)}</option>`).join('');

      overlay.style.display = 'flex';
      await this._loadPackTestImages();
    }

    async _loadPackTestImages() {
      const grid  = this.shadowRoot.getElementById('packtest-images');
      const album = this.shadowRoot.getElementById('packtest-album').value;
      this._packTestSelectedImage = null;
      grid.innerHTML = '<div class="modal-file-summary">Loading photos…</div>';

      let images = [];
      try {
        const url = album
          ? `/api/digital_frames/library/list?album=${encodeURIComponent(album)}`
          : '/api/digital_frames/library/list';
        const resp = await fetch(url, { headers: this._authHeaders() });
        const result = await resp.json();
        images = result.images || [];
      } catch (err) {
        console.warn('[fraimic-panel] library load for packer test failed:', err);
      }

      if (!images.length) {
        grid.innerHTML = '<div class="modal-file-summary">No photos here yet.</div>';
        return;
      }

      grid.innerHTML = '';
      for (const image of images) {
        const cell = document.createElement('div');
        cell.className = 'image-picker-cell';
        cell.dataset.imageId = image.image_id;
        cell.title = image.filename;
        cell.innerHTML = `<div class="image-picker-thumb">🖼</div>`;
        this._loadThumbnail(image.image_id, cell.querySelector('.image-picker-thumb'));
        cell.addEventListener('click', () => {
          grid.querySelectorAll('.image-picker-cell.selected').forEach(c => c.classList.remove('selected'));
          cell.classList.add('selected');
          this._packTestSelectedImage = image.image_id;
        });
        grid.appendChild(cell);
      }
    }

    // Sends the picked image twice, one frame at a time: Frame A with the
    // legacy packer, Frame B with the fast packer. Each send carries the
    // packer override, which makes the backend bypass the .bin cache in
    // both directions (see LibraryManager.async_get_bin_for_send).
    async _runPackTest() {
      const fb  = this.shadowRoot.getElementById('packtest-fb');
      const log = this.shadowRoot.getElementById('packtest-log');
      const btn = this.shadowRoot.getElementById('packtest-go');
      const imageId  = this._packTestSelectedImage;
      const entityA  = this.shadowRoot.getElementById('packtest-frame-a').value;
      const entityB  = this.shadowRoot.getElementById('packtest-frame-b').value;

      const fail = (msg) => {
        fb.className = 'feedback err';
        fb.textContent = msg;
        fb.style.display = 'block';
      };
      fb.style.display = 'none';
      if (!imageId) return fail('Pick an image first.');
      if (!entityA || !entityB) return fail('Pick both frames.');
      if (entityA === entityB) return fail('Pick two different frames.');

      btn.disabled = true;
      log.textContent = '';
      let failed = false;

      for (const [entityId, packer] of [[entityA, 'legacy'], [entityB, 'fast']]) {
        const frame = this._frames.find(f => f.entityId === entityId);
        const name = frame ? frame.title : entityId;
        log.textContent += `Sending with ${packer} packer to "${name}" (cache bypassed)…\n`;
        const t0 = performance.now();
        try {
          // URL-encoded rather than FormData purely for simplicity -- the
          // backend's request.post() parses both identically.
          const resp = await fetch('/api/digital_frames/library/send', {
            method: 'POST',
            headers: { ...this._authHeaders(), 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ entity_id: entityId, image_id: imageId, packer }),
          });
          const result = await resp.json().catch(() => ({}));
          if (!resp.ok || !result.success) {
            throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
          }
          const secs = ((performance.now() - t0) / 1000).toFixed(1);
          log.textContent += `  ✓ done in ${secs}s (${result.bytes_sent} bytes)\n`;
        } catch (err) {
          const secs = ((performance.now() - t0) / 1000).toFixed(1);
          log.textContent += `  ✗ failed after ${secs}s: ${err.message}\n`;
          failed = true;
          break;
        }
      }

      if (!failed) {
        log.textContent += '\nDone. Compare the two frames — they should be pixel-identical, dither pattern included.';
      }
      btn.disabled = false;
    }

    // -----------------------------------------------------------------------
    // Library: crop editor (aspect dictated by the selected frame)
    // -----------------------------------------------------------------------

    // Frames the crop editor can target: anything discovery found with
    // usable render dimensions. width/height here are the frame's
    // *effective* composition dimensions from /api/digital_frames/frames -- they
    // already reflect the frame's orientation lock, so the crop box aspect
    // simply follows the selected frame. No free size/orientation choice:
    // the frame dictates the shape (that's the whole point of the lock).
    _editorFrames() {
      return this._frames.filter(f =>
        Number.isInteger(f.width) && Number.isInteger(f.height)
      );
    }

    // Human summary of where a crop is headed, shown under the frame select.
    _editorFrameLabel(frame) {
      const portrait = frame.height >= frame.width;
      const orient = portrait ? 'portrait' : 'landscape';
      const locked = frame.orientation && frame.orientation !== 'auto';
      const size = frame.size ? `${frame.size}" ` : '';
      return `${size}${orient}${locked ? ' (locked)' : ''}`;
    }

    // Centered crop rectangle (normalized x0,y0,x1,y1) matching targetW:targetH,
    // as large as the original image allows, optionally re-centered on a
    // given point so switching size/orientation doesn't jump wildly.
    _editorComputeCoverBox(naturalW, naturalH, targetW, targetH, centerX = 0.5, centerY = 0.5) {
      const ar = targetW / targetH;
      const origAr = naturalW / naturalH;
      let cropWFrac, cropHFrac;
      if (origAr > ar) {
        cropHFrac = 1;
        cropWFrac = (naturalH * ar) / naturalW;
      } else {
        cropWFrac = 1;
        cropHFrac = (naturalW / ar) / naturalH;
      }
      let x0 = centerX - cropWFrac / 2;
      let y0 = centerY - cropHFrac / 2;
      x0 = Math.min(Math.max(x0, 0), 1 - cropWFrac);
      y0 = Math.min(Math.max(y0, 0), 1 - cropHFrac);
      return [x0, y0, x0 + cropWFrac, y0 + cropHFrac];
    }

    // Attach the editor's static (one-time) event listeners. Called once
    // from _init() right after _buildShell() creates the overlay markup.
    _wireEditor() {
      const root = this.shadowRoot;
      root.getElementById('editor-back').addEventListener('click', () => this._closeEditor());
      root.getElementById('editor-cancel').addEventListener('click', () => this._closeEditor());
      root.getElementById('editor-reset').addEventListener('click', () => this._editorResetCrop());
      root.getElementById('editor-add-album').addEventListener('click', () => this._editorAddToAlbum());
      root.getElementById('editor-voice-name').addEventListener('click', () => {
        if (this._editorState) this._openVoicePicker(this._editorState.image);
      });
      root.getElementById('editor-tags').addEventListener('click', () => {
        if (this._editorState) this._openTagsPicker(this._editorState.image);
      });
      root.getElementById('editor-save-crop').addEventListener('click', () => this._editorSaveCropAction());
      root.getElementById('editor-send').addEventListener('click', () => this._editorSendToCanvas());
      root.getElementById('editor-delete').addEventListener('click', () => this._editorDeleteImage());

      // The frame select drives the crop aspect: picking a different frame
      // reloads that frame's saved crop (or a centered cover box).
      root.getElementById('editor-frame-select').addEventListener('change', (e) => {
        if (this._editorState) this._editorSetFrame(e.target.value);
      });

      root.getElementById('editor-compat-select').addEventListener('change', async (e) => {
        const st = this._editorState;
        if (!st) return;
        const val = e.target.value;
        try {
          const resp = await fetch(`/api/digital_frames/library/image/${st.image.image_id}/orientation_lock`, {
            method: 'POST',
            headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
            body: JSON.stringify({ orientation_lock: val }),
          });
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          const data = await resp.json();
          st.image.orientation_lock = val;
          const cached = this._library.find(img => img.image_id === st.image.image_id);
          if (cached) cached.orientation_lock = val;
          this._editorUpdateFrameSelectOptions(st.image);
          this._renderLibrary();
        } catch (err) {
          this._editorShowFb('err', `Failed to update orientation compatibility: ${err.message}`);
        }
      });

      const cropEl = root.getElementById('editor-cropbox');
      cropEl.addEventListener('pointerdown', (e) => {
        if (e.target.classList.contains('crop-handle')) return;
        this._editorBeginDrag(e, 'move', null);
      });
      cropEl.querySelectorAll('.crop-handle').forEach(handle => {
        handle.addEventListener('pointerdown', (e) => {
          this._editorBeginDrag(e, 'resize', handle.dataset.handle);
        });
      });
    }

    // Open the editor for a library image. Defaults to whichever frame
    // already has a saved crop for its effective resolution (if any), loads
    // the full image, then renders. presetFrameEntityId (optional) pins the
    // initial target instead -- used when arriving from a specific frame's
    // wall picker, where "this frame" is the only target that makes sense.
    async _openEditor(image, presetFrameEntityId = null) {
      const frames = this._editorFrames();

      // Default to whichever frame or orientation already has a saved crop.
      let initialVal = 'generic_portrait';
      if (image.crops && image.crops['portrait']) {
        initialVal = 'generic_portrait';
      } else if (image.crops && image.crops['landscape']) {
        initialVal = 'generic_landscape';
      }

      for (const frame of frames) {
        const key = `${frame.width}x${frame.height}`;
        if (image.crops && image.crops[key]) {
          initialVal = frame.entityId;
          break;
        }
      }

      if (presetFrameEntityId && frames.some(f => f.entityId === presetFrameEntityId)) {
        initialVal = presetFrameEntityId;
      }

      const editorState = {
        image,
        frameEntityId: initialVal,
        targetWidth: 0,
        targetHeight: 0,
        naturalW: 0,
        naturalH: 0,
        cropBox: null,
        cropIsSaved: false,
      };
      this._editorState = editorState;

      const select = this.shadowRoot.getElementById('editor-frame-select');
      this.shadowRoot.getElementById('editor-reset').disabled = false;
      this.shadowRoot.getElementById('editor-add-album').disabled = false;
      // Disabled until the image actually finishes loading below -- clicking
      // either while targetWidth/targetHeight/cropBox are still placeholder
      // zeros/null used to be able to submit {width:0, height:0, crop_box:
      // null} to the crop-save endpoint.
      this.shadowRoot.getElementById('editor-save-crop').disabled = true;
      this.shadowRoot.getElementById('editor-send').disabled = true;

      let optionsHtml = '';
      optionsHtml += `<optgroup label="Generic Orientations">`;
      optionsHtml += `<option value="generic_portrait">Generic Portrait (3:4)</option>`;
      optionsHtml += `<option value="generic_landscape">Generic Landscape (16:9)</option>`;
      optionsHtml += `</optgroup>`;
      if (frames.length > 0) {
        optionsHtml += `<optgroup label="Frames">`;
        optionsHtml += frames.map(f =>
          `<option value="${this._esc(f.entityId)}">${this._esc(f.title)} — ${this._esc(this._editorFrameLabel(f))}</option>`
        ).join('');
        optionsHtml += `</optgroup>`;
      }

      select.innerHTML = optionsHtml;
      select.disabled = false;
      select.value = initialVal;
      this.shadowRoot.getElementById('editor-compat-select').value = image.orientation_lock || 'unlocked';
      this._editorUpdateFrameSelectOptions(image);
      const overlay = this.shadowRoot.getElementById('editor-overlay');
      overlay.style.display = 'flex';

      let titleHtml = `${this._esc(image.filename)}`;
      if (image.voice_name) {
        titleHtml += ` <span style="font-size:12px;color:#10b981;font-weight:bold;margin-left:8px">🗣 "${this._esc(image.voice_name)}"</span>`;
      }
      if (image.tags && image.tags.length) {
        titleHtml += ` <span style="font-size:12px;color:#3b82f6;font-weight:bold;margin-left:8px">🏷️ ${image.tags.map(t => `#${this._esc(t)}`).join(', ')}</span>`;
      }
      this.shadowRoot.getElementById('editor-title').innerHTML = titleHtml;

      const img = this.shadowRoot.getElementById('editor-img');
      img.removeAttribute('src');
      const cropEl = this.shadowRoot.getElementById('editor-cropbox');
      if (cropEl) cropEl.style.display = 'none';

      // Identity of this specific open, not just this.image_id: if the
      // editor is closed and reopened for a different image while this
      // fetch/decode is still in flight, this._editorState is reassigned
      // to a new object, so `this._editorState !== editorState` reliably
      // detects supersession even across a close+reopen of the *same*
      // image_id (a fresh object each time, per _openEditor above).
      try {
        const resp = await fetch(`/api/digital_frames/library/image/${image.image_id}`, {
          headers: this._authHeaders(),
          signal: this._abort.signal,
        });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const blob = await resp.blob();
        if (this._disposed || this._editorState !== editorState) return;
        if (this._editorImgUrl) URL.revokeObjectURL(this._editorImgUrl);
        this._editorImgUrl = URL.createObjectURL(blob);
        img.src = this._editorImgUrl;
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = () => reject(new Error('image decode failed'));
        });
        if (this._disposed || this._editorState !== editorState) return;
        editorState.naturalW = img.naturalWidth;
        editorState.naturalH = img.naturalHeight;
      } catch (err) {
        if (this._disposed || this._editorState !== editorState) return;
        this._editorShowFb('err', `Couldn't load image: ${err.message}`);
        return;
      }

      this.shadowRoot.getElementById('editor-save-crop').disabled = false;
      this.shadowRoot.getElementById('editor-send').disabled = false;
      this._editorSetFrame(editorState.frameEntityId);
    }

    _closeEditor() {
      const overlay = this.shadowRoot.getElementById('editor-overlay');
      overlay.style.display = 'none';
      if (this._editorImgUrl) {
        URL.revokeObjectURL(this._editorImgUrl);
        this._editorImgUrl = null;
      }
      this._editorDrag = null;
      this._editorState = null;
    }

    _editorUpdateFrameSelectOptions(image) {
      const select = this.shadowRoot.getElementById('editor-frame-select');
      if (!select) return;
      const lock = image.orientation_lock || 'unlocked';
      const frames = this._editorFrames();

      [...select.querySelectorAll('option')].forEach(opt => {
        const val = opt.value;
        if (val === 'generic_portrait') {
          opt.disabled = lock === 'landscape';
          let text = opt.textContent.replace(' (Incompatible)', '');
          opt.textContent = lock === 'landscape' ? text + ' (Incompatible)' : text;
        } else if (val === 'generic_landscape') {
          opt.disabled = lock === 'portrait';
          let text = opt.textContent.replace(' (Incompatible)', '');
          opt.textContent = lock === 'portrait' ? text + ' (Incompatible)' : text;
        } else if (val && !val.startsWith('generic_')) {
          const frame = frames.find(f => f.entityId === val);
          if (frame) {
            let isMismatched = false;
            if (lock === 'portrait' && frame.orientation === 'landscape') isMismatched = true;
            if (lock === 'landscape' && frame.orientation === 'portrait') isMismatched = true;
            opt.disabled = isMismatched;
            let text = opt.textContent.replace(' (Incompatible)', '');
            opt.textContent = isMismatched ? text + ' (Incompatible)' : text;
          }
        }
      });
    }

    _editorSetFrame(entityId) {
      const st = this._editorState;
      let targetWidth, targetHeight, key, isGeneric = false;

      if (entityId === 'generic_portrait') {
        targetWidth = 1200;
        targetHeight = 1600;
        key = 'portrait';
        isGeneric = true;
        st.frameEntityId = 'generic_portrait';
      } else if (entityId === 'generic_landscape') {
        targetWidth = 2560;
        targetHeight = 1440;
        key = 'landscape';
        isGeneric = true;
        st.frameEntityId = 'generic_landscape';
      } else {
        const frame = this._editorFrames().find(f => f.entityId === entityId)
          || this._editorFrames()[0];
        if (frame) {
          targetWidth = frame.width;
          targetHeight = frame.height;
          key = `${frame.width}x${frame.height}`;
          st.frameEntityId = frame.entityId;
        } else {
          // If no frames exist at all
          targetWidth = 1200;
          targetHeight = 1600;
          key = 'portrait';
          isGeneric = true;
          st.frameEntityId = 'generic_portrait';
        }
      }

      st.targetWidth = targetWidth;
      st.targetHeight = targetHeight;

      const saved = st.image.crops && st.image.crops[key];
      if (saved) {
        st.cropBox = saved.slice();
        st.cropIsSaved = true;
      } else {
        let cx = 0.5, cy = 0.5;
        if (st.cropBox) {
          cx = (st.cropBox[0] + st.cropBox[2]) / 2;
          cy = (st.cropBox[1] + st.cropBox[3]) / 2;
        }
        st.cropBox = this._editorComputeCoverBox(st.naturalW, st.naturalH, targetWidth, targetHeight, cx, cy);
        st.cropIsSaved = false;
      }

      const hint = this.shadowRoot.getElementById('editor-frame-hint');
      const sendBtn = this.shadowRoot.getElementById('editor-send');
      if (isGeneric) {
        sendBtn.disabled = true;
        sendBtn.title = 'Select a physical frame to enable sending.';
        if (st.frameEntityId === 'generic_portrait') {
          hint.textContent = 'Generic 3:4 portrait aspect ratio crop. Saved to "portrait" fallback.';
        } else {
          hint.textContent = 'Generic 16:9 landscape aspect ratio crop. Saved to "landscape" fallback.';
        }
      } else {
        sendBtn.disabled = false;
        sendBtn.title = '';
        const frame = this._editorFrames().find(f => f.entityId === st.frameEntityId);
        const portrait = frame.height >= frame.width;
        const locked = frame.orientation && frame.orientation !== 'auto';
        hint.textContent = locked
          ? `Frame is locked to ${frame.orientation} — adjust the ${portrait ? 'portrait' : 'landscape'} crop window below.`
          : `Crop follows this frame's current ${portrait ? 'portrait' : 'landscape'} orientation.`;
      }

      this._editorRenderCropBox();
    }

    // The on-screen rect (in editor-stage-local pixels) that the image is
    // actually rendered into -- accounts for the letterboxing object-fit:
    // contain introduces when the image's aspect ratio differs from the
    // stage's.
    _editorImageRect() {
      const stage = this.shadowRoot.getElementById('editor-stage');
      const stageW = stage.clientWidth;
      const stageH = stage.clientHeight;
      const { naturalW, naturalH } = this._editorState;
      if (!naturalW || !naturalH) {
        return { offsetX: 0, offsetY: 0, renderedW: stageW, renderedH: stageH };
      }
      const scale = Math.min(stageW / naturalW, stageH / naturalH);
      const renderedW = naturalW * scale;
      const renderedH = naturalH * scale;
      return {
        offsetX: (stageW - renderedW) / 2,
        offsetY: (stageH - renderedH) / 2,
        renderedW,
        renderedH,
      };
    }

    _editorRenderCropBox() {
      const box = this._editorState && this._editorState.cropBox;
      if (!box) return;
      const { offsetX, offsetY, renderedW, renderedH } = this._editorImageRect();
      const el = this.shadowRoot.getElementById('editor-cropbox');
      el.style.display = '';
      el.style.left   = `${offsetX + box[0] * renderedW}px`;
      el.style.top    = `${offsetY + box[1] * renderedH}px`;
      el.style.width  = `${(box[2] - box[0]) * renderedW}px`;
      el.style.height = `${(box[3] - box[1]) * renderedH}px`;
    }

    _editorBeginDrag(e, mode, handle) {
      e.preventDefault();
      e.stopPropagation();
      this._editorDrag = {
        mode,
        handle,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startBox: this._editorState.cropBox.slice(),
        imgRect: this._editorImageRect(),
      };
      // signal: if the panel is detached mid-drag, _dispose severs these.
      window.addEventListener('pointermove', this._onEditorPointerMove, { signal: this._abort.signal });
      window.addEventListener('pointerup', this._onEditorPointerUp, { signal: this._abort.signal });
    }

    _onEditorPointerMove(e) {
      const drag = this._editorDrag;
      if (!drag) return;
      const { renderedW, renderedH } = drag.imgRect;
      const dxNorm = (e.clientX - drag.startClientX) / renderedW;
      const dyNorm = (e.clientY - drag.startClientY) / renderedH;
      const [sx0, sy0, sx1, sy1] = drag.startBox;

      let box;
      if (drag.mode === 'move') {
        const w = sx1 - sx0, h = sy1 - sy0;
        let x0 = Math.min(Math.max(sx0 + dxNorm, 0), 1 - w);
        let y0 = Math.min(Math.max(sy0 + dyNorm, 0), 1 - h);
        box = [x0, y0, x0 + w, y0 + h];
      } else {
        const ar = this._editorState.targetWidth / this._editorState.targetHeight;
        box = this._editorResizeBox(drag.startBox, drag.handle, dxNorm, dyNorm, ar);
      }

      // State updates stay synchronous (pointerup persists cropBox); only
      // the DOM render is coalesced to one write per frame.
      this._editorState.cropBox = box;
      if (this._editorRenderRaf) return;
      this._editorRenderCropBox();
      this._editorRenderRaf = requestAnimationFrame(() => {
        this._editorRenderRaf = null;
        if (this._editorState) this._editorRenderCropBox();
      });
    }

    _onEditorPointerUp() {
      this._editorDrag = null;
      window.removeEventListener('pointermove', this._onEditorPointerMove);
      window.removeEventListener('pointerup', this._onEditorPointerUp);
      if (this._editorRenderRaf) {
        cancelAnimationFrame(this._editorRenderRaf);
        this._editorRenderRaf = null;
      }
      if (this._editorState) {
        this._editorState.cropIsSaved = false;
        this._editorRenderCropBox(); // land exactly on the final box
      }
    }

    // AR-locked resize: the corner opposite the dragged handle stays fixed
    // (the "anchor"); the dragged corner's distance from the anchor sets the
    // box size along whichever axis moved further, with the other axis
    // derived from the target aspect ratio. Clamped to stay inside [0,1].
    _editorResizeBox(startBox, handle, dxNorm, dyNorm, ar) {
      const [sx0, sy0, sx1, sy1] = startBox;
      const anchors = { tl: [sx1, sy1], tr: [sx0, sy1], bl: [sx1, sy0], br: [sx0, sy0] };
      const corners = { tl: [sx0, sy0], tr: [sx1, sy0], bl: [sx0, sy1], br: [sx1, sy1] };
      const [ax, ay] = anchors[handle];
      const [fx0, fy0] = corners[handle];
      const fx = fx0 + dxNorm;
      const fy = fy0 + dyNorm;

      let w = Math.abs(fx - ax);
      let h = Math.abs(fy - ay);
      if (h * ar > w) {
        w = h * ar;
      } else {
        h = w / ar;
      }
      const minW = 0.05;
      if (w < minW) { w = minW; h = w / ar; }

      const dirX = fx >= ax ? 1 : -1;
      const dirY = fy >= ay ? 1 : -1;
      let x0 = dirX > 0 ? ax : ax - w;
      let x1 = dirX > 0 ? ax + w : ax;
      let y0 = dirY > 0 ? ay : ay - h;
      let y1 = dirY > 0 ? ay + h : ay;

      if (x0 < 0) { x0 = 0; x1 = Math.min(x0 + w, 1); }
      if (x1 > 1) { x1 = 1; x0 = Math.max(x1 - w, 0); }
      if (y0 < 0) { y0 = 0; y1 = Math.min(y0 + h, 1); }
      if (y1 > 1) { y1 = 1; y0 = Math.max(y1 - h, 0); }
      if (x1 - x0 > 1) { x0 = 0; x1 = 1; }
      if (y1 - y0 > 1) { y0 = 0; y1 = 1; }

      return [x0, y0, x1, y1];
    }

    async _editorSaveCrop() {
      const st = this._editorState;
      let w = st.targetWidth;
      let h = st.targetHeight;
      if (st.frameEntityId === 'generic_portrait') {
        w = 'portrait';
        h = 0;
      } else if (st.frameEntityId === 'generic_landscape') {
        w = 'landscape';
        h = 0;
      }

      const resp = await fetch('/api/digital_frames/library/crop', {
        method: 'POST',
        headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image_id: st.image.image_id,
          width: w,
          height: h,
          crop_box: st.cropBox,
        }),
      });
      const result = await resp.json().catch(() => ({}));
      if (!resp.ok || !result.success) {
        throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
      }
      st.image.crops = result.image.crops;
      st.cropIsSaved = true;
      const libImg = this._library.find(i => i.image_id === st.image.image_id);
      if (libImg) libImg.crops = result.image.crops;
    }

    async _editorSaveCropAction() {
      const btn = this.shadowRoot.getElementById('editor-save-crop');
      const prevText = btn.textContent;
      btn.disabled = true;
      btn.textContent = '⏳ Saving…';
      try {
        await this._editorSaveCrop();
        this._editorShowFb('ok', '✓ Crop saved!');
      } catch (err) {
        this._editorShowFb('err', `Failed to save crop: ${err.message}`);
      }
      btn.disabled = false;
      btn.textContent = prevText;
    }

    // Reverts to the original (uncropped/letterboxed) framing for the
    // current size+orientation -- distinct from Cancel, which just discards
    // unsaved in-editor changes without touching what's persisted.
    async _editorResetCrop() {
      const st = this._editorState;
      let w = st.targetWidth;
      let h = st.targetHeight;
      if (st.frameEntityId === 'generic_portrait') {
        w = 'portrait';
        h = 0;
      } else if (st.frameEntityId === 'generic_landscape') {
        w = 'landscape';
        h = 0;
      }
      try {
        const resp = await fetch('/api/digital_frames/library/crop', {
          method: 'DELETE',
          headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ image_id: st.image.image_id, width: w, height: h }),
        });
        const result = await resp.json().catch(() => ({}));
        if (!resp.ok || !result.success) {
          throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
        }
        st.image.crops = result.image.crops;
        const libImg = this._library.find(i => i.image_id === st.image.image_id);
        if (libImg) libImg.crops = result.image.crops;

        st.cropBox = this._editorComputeCoverBox(st.naturalW, st.naturalH, st.targetWidth, st.targetHeight);
        st.cropIsSaved = false;
        this._editorRenderCropBox();
        this._editorShowFb('ok', 'Reverted to the automatic framing for this target.');
      } catch (err) {
        this._editorShowFb('err', `Couldn't reset crop: ${err.message}`);
      }
    }

    async _editorAddToAlbum() {
      try {
        // Preserve whatever crop adjustment the user was mid-editing.
        await this._editorSaveCrop();
      } catch (err) {
        // Surface the failure rather than silently discarding the edit --
        // still open the picker so album management isn't blocked by it.
        this._editorShowFb('err', `Couldn't save crop: ${err.message}`);
      }
      await this._openAlbumPicker(this._editorState.image);
    }

    // -----------------------------------------------------------------------
    // Album picker (used from the crop editor's "＋ Add to Album" button)
    // -----------------------------------------------------------------------

    _wireAlbumPicker() {
      this.shadowRoot.getElementById('album-picker-cancel').addEventListener('click', () => this._closeAlbumPicker());
      this.shadowRoot.getElementById('album-picker-save').addEventListener('click', () => this._saveAlbumPicker());
    }

    async _openAlbumPicker(image) {
      // A pending auto-close from a previous save (see _saveAlbumPicker)
      // must not fire against whatever gets opened next.
      if (this._albumPickerCloseTimer) {
        clearTimeout(this._albumPickerCloseTimer);
        this._albumPickerCloseTimer = null;
      }
      await this._loadAlbums();
      this._albumPickerImage = image;

      const overlay      = this.shadowRoot.getElementById('album-picker-overlay');
      const list          = this.shadowRoot.getElementById('album-picker-list');
      const newNameInput = this.shadowRoot.getElementById('album-picker-new-name');
      const fb            = this.shadowRoot.getElementById('album-picker-fb');

      const current = new Set(image.albums && image.albums.length ? image.albums : [DEFAULT_ALBUM]);
      // Union of every known album with whatever this image already carries
      // (covers an album that, for whatever reason, only lives on this image).
      const names = new Set(this._albums.map(a => a.name));
      current.forEach(n => names.add(n));

      list.innerHTML = [...names]
        .sort((a, b) => (a === DEFAULT_ALBUM ? -1 : b === DEFAULT_ALBUM ? 1 : a.localeCompare(b)))
        .map(name => `
          <label>
            <input type="checkbox" value="${this._esc(name)}" ${current.has(name) ? 'checked' : ''}>
            ${this._esc(name)}
          </label>
        `).join('');

      newNameInput.value = '';
      fb.style.display = 'none';
      overlay.style.display = 'flex';
    }

    _closeAlbumPicker() {
      if (this._albumPickerCloseTimer) {
        clearTimeout(this._albumPickerCloseTimer);
        this._albumPickerCloseTimer = null;
      }
      this.shadowRoot.getElementById('album-picker-overlay').style.display = 'none';
      this._albumPickerImage = null;
    }

    async _saveAlbumPicker() {
      const image = this._albumPickerImage;
      if (!image) return;

      const list          = this.shadowRoot.getElementById('album-picker-list');
      const newNameInput = this.shadowRoot.getElementById('album-picker-new-name');
      const fb            = this.shadowRoot.getElementById('album-picker-fb');
      const saveBtn       = this.shadowRoot.getElementById('album-picker-save');

      const checked = [...list.querySelectorAll('input[type="checkbox"]:checked')].map(cb => cb.value);
      const newName = newNameInput.value.trim();
      if (newName) checked.push(newName);

      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving…';

      try {
        const resp = await fetch(`/api/digital_frames/library/image/${image.image_id}/albums`, {
          method: 'POST',
          headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ albums: checked }),
        });
        const result = await resp.json().catch(() => ({}));
        if (!resp.ok || !result.success) {
          throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
        }

        image.albums = result.image.albums;
        const libImg = this._library.find(i => i.image_id === image.image_id);
        if (libImg) libImg.albums = result.image.albums;

        await this._loadAlbums();
        // If we're viewing an album this photo just left, drop it from the grid.
        if (this._currentAlbum && !result.image.albums.includes(this._currentAlbum)) {
          this._library = this._library.filter(i => i.image_id !== image.image_id);
        }
        this._renderLibrary();

        // Show success in the picker's own feedback element -- this may be
        // opened directly from a library card with no editor open, so
        // relying on the editor's feedback element (as before) meant the
        // confirmation silently landed in a hidden part of the DOM.
        fb.className = 'feedback ok';
        fb.textContent = '✓ Albums updated';
        fb.style.display = 'block';
        // Only close if this is still the same picker session -- a fast
        // Cancel + reopen-for-a-different-photo within this window must not
        // have the wrong session slammed shut out from under it.
        this._albumPickerCloseTimer = setTimeout(() => {
          this._albumPickerCloseTimer = null;
          if (this._albumPickerImage && this._albumPickerImage.image_id === image.image_id) {
            this._closeAlbumPicker();
          }
        }, 700);
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Couldn't update albums: ${err.message}`;
        fb.style.display = 'block';
      }

      saveBtn.disabled = false;
      saveBtn.textContent = 'Save';
    }

    // -----------------------------------------------------------------------
    // Voice name picker (used from library cards and crop editor)
    // -----------------------------------------------------------------------

    _wireVoicePicker() {
      this.shadowRoot.getElementById('voice-picker-cancel').addEventListener('click', () => this._closeVoicePicker());
      this.shadowRoot.getElementById('voice-picker-save').addEventListener('click', () => this._saveVoicePicker());
    }

    _openVoicePicker(image) {
      this._voicePickerImage = image;
      const overlay = this.shadowRoot.getElementById('voice-picker-overlay');
      const input = this.shadowRoot.getElementById('voice-picker-name');
      const fb = this.shadowRoot.getElementById('voice-picker-fb');

      input.value = image.voice_name || '';
      fb.style.display = 'none';
      overlay.style.display = 'flex';
    }

    _closeVoicePicker() {
      this.shadowRoot.getElementById('voice-picker-overlay').style.display = 'none';
      this._voicePickerImage = null;
    }

    async _saveVoicePicker() {
      const image = this._voicePickerImage;
      if (!image) return;

      const input = this.shadowRoot.getElementById('voice-picker-name');
      const fb = this.shadowRoot.getElementById('voice-picker-fb');
      const saveBtn = this.shadowRoot.getElementById('voice-picker-save');

      const name = input.value.trim();

      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving…';
      fb.style.display = 'none';

      try {
        const resp = await fetch(`/api/digital_frames/library/image/${image.image_id}/voice_name`, {
          method: 'POST',
          headers: {
            ...this._authHeaders(),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ voice_name: name || null }),
        });
        const result = await resp.json().catch(() => ({}));
        if (resp.ok && result.success) {
          image.voice_name = name || null;
          const libImg = this._library.find(i => i.image_id === image.image_id);
          if (libImg) libImg.voice_name = name || null;

          const editorOverlay = this.shadowRoot.getElementById('editor-overlay');
          if (editorOverlay && editorOverlay.style.display === 'flex') {
            const titleEl = this.shadowRoot.getElementById('editor-title');
            let titleHtml = `${this._esc(image.filename)}`;
            if (image.voice_name) {
              titleHtml += ` <span style="font-size:12px;color:#10b981;font-weight:bold;margin-left:8px">🗣 "${this._esc(image.voice_name)}"</span>`;
            }
            if (image.tags && image.tags.length) {
              titleHtml += ` <span style="font-size:12px;color:#3b82f6;font-weight:bold;margin-left:8px">🏷️ ${image.tags.map(t => `#${this._esc(t)}`).join(', ')}</span>`;
            }
            titleEl.innerHTML = titleHtml;
          }

          this._renderLibrary();
          this._closeVoicePicker();
        } else {
          fb.className = 'feedback err';
          fb.textContent = result.message || 'Failed to save voice name';
          fb.style.display = 'block';
        }
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Network error: ${err.message}`;
        fb.style.display = 'block';
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save';
      }
    }

    _wireTagsPicker() {
      this.shadowRoot.getElementById('tags-picker-cancel').addEventListener('click', () => this._closeTagsPicker());
      this.shadowRoot.getElementById('tags-picker-save').addEventListener('click', () => this._saveTagsPicker());
    }

    _openTagsPicker(image) {
      this._tagsPickerImage = image;
      const overlay = this.shadowRoot.getElementById('tags-picker-overlay');
      const input = this.shadowRoot.getElementById('tags-picker-input');
      const fb = this.shadowRoot.getElementById('tags-picker-fb');

      input.value = image.tags ? image.tags.join(', ') : '';
      fb.style.display = 'none';
      overlay.style.display = 'flex';
    }

    _closeTagsPicker() {
      this.shadowRoot.getElementById('tags-picker-overlay').style.display = 'none';
      this._tagsPickerImage = null;
    }

    async _saveTagsPicker() {
      const image = this._tagsPickerImage;
      if (!image) return;

      const input = this.shadowRoot.getElementById('tags-picker-input');
      const fb = this.shadowRoot.getElementById('tags-picker-fb');
      const saveBtn = this.shadowRoot.getElementById('tags-picker-save');

      const tagsList = input.value.split(',')
        .map(t => t.trim())
        .filter(t => t.length > 0);

      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving…';
      fb.style.display = 'none';

      try {
        const resp = await fetch(`/api/digital_frames/library/image/${image.image_id}/tags`, {
          method: 'POST',
          headers: {
            ...this._authHeaders(),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ tags: tagsList }),
        });
        const result = await resp.json().catch(() => ({}));
        if (resp.ok && result.success) {
          const savedTags = result.image ? result.image.tags : tagsList;
          image.tags = savedTags;
          const libImg = this._library.find(i => i.image_id === image.image_id);
          if (libImg) libImg.tags = savedTags;

          const editorOverlay = this.shadowRoot.getElementById('editor-overlay');
          if (editorOverlay && editorOverlay.style.display === 'flex') {
            const titleEl = this.shadowRoot.getElementById('editor-title');
            let titleHtml = `${this._esc(image.filename)}`;
            if (image.voice_name) {
              titleHtml += ` <span style="font-size:12px;color:#10b981;font-weight:bold;margin-left:8px">🗣 "${this._esc(image.voice_name)}"</span>`;
            }
            if (image.tags && image.tags.length) {
              titleHtml += ` <span style="font-size:12px;color:#3b82f6;font-weight:bold;margin-left:8px">🏷️ ${image.tags.map(t => `#${this._esc(t)}`).join(', ')}</span>`;
            }
            titleEl.innerHTML = titleHtml;
          }

          this._renderLibrary();
          this._closeTagsPicker();
        } else {
          fb.className = 'feedback err';
          fb.textContent = result.message || 'Failed to save tags';
          fb.style.display = 'block';
        }
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Network error: ${err.message}`;
        fb.style.display = 'block';
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save';
      }
    }

    // -----------------------------------------------------------------------
    // Create Album: name a new album and multi-select photos into it.
    // -----------------------------------------------------------------------

    _wireAlbumCreate() {
      this.shadowRoot.getElementById('album-create-cancel').addEventListener('click', () => {
        // Distinct from _closeAlbumCreateModal() also being called on
        // successful completion -- only an explicit Cancel click should
        // tell an in-flight save not to navigate the panel afterward.
        this._albumCreateCancelled = true;
        this._closeAlbumCreateModal();
      });
      this.shadowRoot.getElementById('album-create-save').addEventListener('click', () => this._saveAlbumCreate());
    }

    async _openAlbumCreateModal() {
      const overlay   = this.shadowRoot.getElementById('album-create-overlay');
      const nameInput = this.shadowRoot.getElementById('album-create-name');
      const grid       = this.shadowRoot.getElementById('album-create-images');
      const fb         = this.shadowRoot.getElementById('album-create-fb');

      nameInput.value = '';
      fb.style.display = 'none';
      this._albumCreateSelected = new Set();
      this._albumCreateCancelled = false;

      grid.innerHTML = '<div class="modal-file-summary">Loading photos…</div>';

      let images = [];
      try {
        const resp = await fetch('/api/digital_frames/library/list', { headers: this._authHeaders() });
        const result = await resp.json();
        images = result.images || [];
      } catch (err) {
        console.warn('[fraimic-panel] library load for create-album failed:', err);
      }

      if (!images.length) {
        grid.innerHTML = '<div class="modal-file-summary">No photos in the library yet.</div>';
      } else {
        grid.innerHTML = '';
        for (const image of images) {
          const cell = document.createElement('div');
          cell.className = 'image-picker-cell';
          cell.dataset.imageId = image.image_id;
          cell.title = image.filename;
          // The thumbnail and the check badge are siblings, not
          // parent/child -- _loadThumbnail replaces its target element's
          // innerHTML wholesale, which would wipe out the badge if it were
          // nested underneath.
          cell.innerHTML = `
            <div class="image-picker-thumb">🖼</div>
            <div class="image-picker-check">✓</div>
          `;
          this._loadThumbnail(image.image_id, cell.querySelector('.image-picker-thumb'));
          cell.addEventListener('click', () => {
            const id = cell.dataset.imageId;
            if (this._albumCreateSelected.has(id)) {
              this._albumCreateSelected.delete(id);
              cell.classList.remove('selected');
            } else {
              this._albumCreateSelected.add(id);
              cell.classList.add('selected');
            }
          });
          grid.appendChild(cell);
        }
      }

      overlay.style.display = 'flex';
    }

    _closeAlbumCreateModal() {
      this.shadowRoot.getElementById('album-create-overlay').style.display = 'none';
      this._albumCreateSelected = new Set();
    }

    async _saveAlbumCreate() {
      const nameInput = this.shadowRoot.getElementById('album-create-name');
      const fb         = this.shadowRoot.getElementById('album-create-fb');
      const saveBtn    = this.shadowRoot.getElementById('album-create-save');

      const name = nameInput.value.trim();
      if (!name) {
        fb.className = 'feedback err';
        fb.textContent = 'Enter a name for the album.';
        fb.style.display = 'block';
        return;
      }
      if (!this._albumCreateSelected.size) {
        fb.className = 'feedback err';
        fb.textContent = 'Select at least one photo.';
        fb.style.display = 'block';
        return;
      }

      this._albumCreateCancelled = false;
      saveBtn.disabled = true;
      saveBtn.textContent = 'Creating…';

      try {
        const resp = await fetch(`/api/digital_frames/library/albums/${encodeURIComponent(name)}/images`, {
          method: 'POST',
          headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ image_ids: [...this._albumCreateSelected] }),
        });
        const result = await resp.json().catch(() => ({}));
        if (!resp.ok || !result.success) {
          throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
        }

        if (this._albumCreateCancelled) {
          // User dismissed the modal while this was in flight -- the album
          // was still created server-side, just don't yank them into it.
          await this._loadAlbums();
          this._renderLibrary();
        } else {
          this._closeAlbumCreateModal();
          await this._loadAlbums();
          await this._openAlbum(name);
          if (!result.count) {
            // Every selected photo already carried this tag (e.g. the name
            // matched an existing album exactly) -- land in the album
            // since that's still accurate, just don't imply anything new
            // was added.
            const libFb = this.shadowRoot.getElementById('lib-fb');
            libFb.className = 'feedback ok';
            libFb.textContent = `"${name}" already contained every photo you selected.`;
            libFb.style.display = 'block';
            setTimeout(() => { libFb.style.display = 'none'; }, 5000);
          }
        }
      } catch (err) {
        if (!this._albumCreateCancelled) {
          fb.className = 'feedback err';
          fb.textContent = `Couldn't create album: ${err.message}`;
          fb.style.display = 'block';
        }
      }

      saveBtn.disabled = false;
      saveBtn.textContent = 'Create Album';
    }

    // -----------------------------------------------------------------------
    // Scenes: a saved (frame, image) assignment list sendable all at once.
    // Scenes are only ever created/edited/deleted through the wall canvas
    // below (see _saveWallScene/_deleteWallScene) -- there's no separate
    // scene list or editor.
    // -----------------------------------------------------------------------

    async _loadScenes() {
      try {
        const resp = await fetch('/api/digital_frames/scenes', { headers: this._authHeaders() });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const result = await resp.json();
        this._scenes = result.scenes || [];
        return true;
      } catch (err) {
        console.error('[fraimic-panel] scenes load failed:', err);
        this._scenes = [];
        return false;
      }
    }

    // -----------------------------------------------------------------------
    // Walls -- a virtual layout of a subset of the user's frames, positioned
    // the way they're physically hung. Pure panel-local state: a wall only
    // stores where each frame sits on a free-form canvas, never which image
    // it shows. Loading a scene onto a wall and saving back is done entirely
    // against the existing scenes API -- see _saveWallScene. This canvas is
    // the entire content of the Scenes tab -- there's no wall selection
    // gate: the first wall (or an empty draft, if none exists yet) is always
    // showing, and a frame behaves identically whether it's placed on the
    // canvas or still sitting in the palette -- click it either way to
    // assign/change its image; dragging only ever changes its position.
    // -----------------------------------------------------------------------

    _wireWallToolbar() {
      // No unsaved-changes guard: layout edits auto-save (debounced), so
      // switching walls never discards anything -- a pending save fires
      // with its own snapshot of the wall it belongs to.

      this.shadowRoot.getElementById('wall-new-btn').addEventListener('click', () => this._createWall());
      this.shadowRoot.getElementById('wall-delete-btn').addEventListener('click', () => this._deleteWall());
      this.shadowRoot.getElementById('wall-scene-select').addEventListener('change', (e) => {
        this._loadSceneOntoWall(e.target.value || null);
      });
      this.shadowRoot.getElementById('wall-save-scene-btn').addEventListener('click', () => this._saveWallScene());
      this.shadowRoot.getElementById('wall-clear-all-btn').addEventListener('click', () => this._clearAllWallAssignments());
      this.shadowRoot.getElementById('wall-delete-scene-btn').addEventListener('click', () => this._deleteWallScene());
      this.shadowRoot.getElementById('wall-send-btn').addEventListener('click', () => this._sendWallToFrames());
      this.shadowRoot.getElementById('wall-schedule-btn').addEventListener('click', () => this._scheduleFromWall());
      this.shadowRoot.getElementById('wall-grid-align-btn').addEventListener('click', () => this._alignWallToGrid());
      const mobileLayoutBtn = this.shadowRoot.getElementById('wall-mobile-layout-btn');
      if (mobileLayoutBtn) {
        mobileLayoutBtn.addEventListener('click', () => {
          const editor = this.shadowRoot.getElementById('wall-editor');
          if (!editor) return;
          const editing = editor.classList.toggle('wall-layout-editing');
          mobileLayoutBtn.classList.toggle('active', editing);
          mobileLayoutBtn.textContent = editing ? '✓ Done Layout' : '✎ Edit Layout';
        });
      }
      this.shadowRoot.getElementById('wall-wallpaper-btn').addEventListener('click', () => this._toggleWallWallpaperMode());
      this.shadowRoot.getElementById('wall-wallpaper-choose-btn').addEventListener('click', () => this._openWallWallpaperPicker());
      this.shadowRoot.getElementById('wall-wallpaper-picker-cancel').addEventListener('click', () => this._closeWallWallpaperPicker());
      this.shadowRoot.getElementById('wall-wallpaper-picker-album').addEventListener('change', () => this._loadWallWallpaperPickerImages());
      const wallpaperPickerOverlay = this.shadowRoot.getElementById('wall-wallpaper-picker-overlay');
      wallpaperPickerOverlay.addEventListener('click', (e) => {
        if (e.target === wallpaperPickerOverlay) this._closeWallWallpaperPicker();
      });

      this.shadowRoot.getElementById('wall-zoom-in-btn').addEventListener('click', () => this._wallZoomStep(1));
      this.shadowRoot.getElementById('wall-zoom-out-btn').addEventListener('click', () => this._wallZoomStep(-1));
      this.shadowRoot.getElementById('wall-zoom-reset-btn').addEventListener('click', () => this._wallZoomReset());

      // The canvas element itself survives re-renders (only its children
      // are rebuilt), so wiring once here is safe.
      const wallCanvasEl = this.shadowRoot.getElementById('wall-canvas');
      wallCanvasEl.addEventListener('wheel', this._onWallWheel, { passive: false });
      // Registered BEFORE the marquee listener below: same-element
      // pointerdown listeners fire in registration order, and this one
      // calls stopImmediatePropagation to claim a two-finger touch for
      // panning before _wallBeginMarquee (or a tile's own _wallBeginDrag,
      // via bubbling) can react to it as a new drag/select.
      wallCanvasEl.addEventListener('pointerdown', (e) => this._wallMaybeBeginPan(e));
      // Rubber-band multi-select starts on the canvas background (tiles
      // handle their own pointerdown, so this only fires on empty space).
      wallCanvasEl.addEventListener('pointerdown', (e) => this._wallBeginMarquee(e));
      window.addEventListener('keydown', this._onWallSpaceKeydown, { signal: this._abort.signal });
      window.addEventListener('keyup', this._onWallSpaceKeyup, { signal: this._abort.signal });
      this.shadowRoot.querySelectorAll('#wall-align-toolbar [data-align]').forEach((btn) => {
        btn.addEventListener('click', () => this._alignWallSelection(btn.dataset.align));
      });
    }

    // Drag on empty canvas: draw a rubber-band and select every tile it
    // touches. A no-movement click on empty canvas clears the selection.
    // Holding shift/ctrl/cmd adds the swept tiles to the existing
    // selection instead of replacing it.
    _wallBeginMarquee(e) {
      // Empty space is either #wall-canvas itself (its own padding/edges)
      // or its .wall-zoom-layer child's own background -- anything deeper
      // (a tile, the wallpaper bg) is that element's own drag, not this.
      // A second touch (two-finger pan) is consumed entirely by the pan
      // detector below, registered first on this same element, via
      // stopImmediatePropagation -- this handler never sees that event.
      if (e.target !== e.currentTarget && e.target !== this._wallZoomLayer()) return;
      e.preventDefault();
      // Same overlapping-pointer-input hazard as _wallBeginDrag: a second
      // marquee start before the first's pointerup used to append a second
      // .wall-marquee box without removing the first, leaking it identically.
      if (this._wallMarquee) {
        this._wallMarquee.box.remove();
        this._wallMarquee = null;
      }
      const additive = e.shiftKey || e.ctrlKey || e.metaKey;
      const box = document.createElement('div');
      box.className = 'wall-marquee';
      // Lives inside .wall-zoom-layer (not #wall-canvas directly) so its
      // position/size can stay in the same logical wall-canvas px as
      // everything else and scale for free with the zoom transform.
      this._wallZoomLayer().appendChild(box);
      this._wallMarquee = {
        box,
        startClientX: e.clientX,
        startClientY: e.clientY,
        additive,
        baseSelection: additive ? new Set(this._wallSelection) : new Set(),
        moved: false,
      };
      window.addEventListener('pointermove', this._onWallMarqueeMove, { signal: this._abort.signal });
      window.addEventListener('pointerup', this._onWallMarqueeUp, { signal: this._abort.signal });
    }

    _onWallMarqueeMove(e) {
      const marquee = this._wallMarquee;
      if (!marquee) return;
      if (!marquee.moved
          && (Math.abs(e.clientX - marquee.startClientX) > 4 || Math.abs(e.clientY - marquee.startClientY) > 4)) {
        marquee.moved = true;
      }
      if (!marquee.moved) return;

      const canvas = this.shadowRoot.getElementById('wall-canvas');
      // Marquee rectangle in logical wall-canvas px (scroll- and
      // zoom-aware) -- the same space _wallPlacements/tile_dims use, and
      // what the box itself is styled in since it lives inside the
      // (transform-scaled) .wall-zoom-layer.
      const p1 = this._wallToLogical(
        Math.min(marquee.startClientX, e.clientX), Math.min(marquee.startClientY, e.clientY)
      );
      const p2 = this._wallToLogical(
        Math.max(marquee.startClientX, e.clientX), Math.max(marquee.startClientY, e.clientY)
      );
      const x1 = p1.x, y1 = p1.y, x2 = p2.x, y2 = p2.y;
      marquee.box.style.left   = `${Math.max(0, x1)}px`;
      marquee.box.style.top    = `${Math.max(0, y1)}px`;
      marquee.box.style.width  = `${Math.max(0, x2 - Math.max(0, x1))}px`;
      marquee.box.style.height = `${Math.max(0, y2 - Math.max(0, y1))}px`;

      // Live selection feedback: tiles light up as the band sweeps them.
      const swept = new Set(marquee.baseSelection);
      for (const [entryId, pos] of Object.entries(this._wallPlacements)) {
        const frame = this._frames.find(f => f.entryId === entryId);
        if (!frame) continue;
        const dims = this._wallTileDims(frame);
        if (x1 < pos.x + dims.width && pos.x < x2
            && y1 < pos.y + dims.height && pos.y < y2) {
          swept.add(entryId);
        }
      }
      marquee.pending = swept;
      for (const tile of canvas.querySelectorAll('.wall-tile')) {
        tile.classList.toggle('selected', swept.has(tile.dataset.entryId));
      }
    }

    _onWallMarqueeUp(e) {
      const marquee = this._wallMarquee;
      if (!marquee) return;
      window.removeEventListener('pointermove', this._onWallMarqueeMove);
      window.removeEventListener('pointerup', this._onWallMarqueeUp);
      marquee.box.remove();
      this._wallMarquee = null;

      if (!marquee.moved) {
        // A plain click on empty canvas deselects everything.
        this._wallSelectTile(null);
        return;
      }
      const ids = [...(marquee.pending || marquee.baseSelection)];
      this._wallSetSelection(ids, ids[0] || null);
    }

    // Align every selected tile to the selection's own extent: outermost
    // edge for top/bottom/left/right, the selection bounding box's midline
    // for middle/center. Rejected outright (with a message naming the
    // pair) if the result would overlap anything -- consistent with the
    // wall's "a colliding move is a no-op, never a shove" rule everywhere
    // else. Alignment intentionally beats the 20px grid: equal edges are
    // the whole point, and mixed tile heights make bottom/middle land
    // off-grid. A later drag re-snaps that tile.
    _alignWallSelection(mode) {
      const fb = this.shadowRoot.getElementById('wall-fb');
      const rects = [];
      for (const id of this._wallSelection) {
        const pos = this._wallPlacements[id];
        const frame = this._frames.find(f => f.entryId === id);
        if (!pos || !frame) continue;
        const dims = this._wallTileDims(frame);
        rects.push({ id, title: frame.title, x: pos.x, y: pos.y, w: dims.width, h: dims.height });
      }
      if (rects.length < 2) return;

      const minX = Math.min(...rects.map(r => r.x));
      const minY = Math.min(...rects.map(r => r.y));
      const maxRight  = Math.max(...rects.map(r => r.x + r.w));
      const maxBottom = Math.max(...rects.map(r => r.y + r.h));

      // Calculate normal alignment targets first
      let targets = rects.map((r) => {
        let { x, y } = r;
        if (mode === 'top')    y = minY;
        if (mode === 'bottom') y = maxBottom - r.h;
        if (mode === 'middle') y = Math.round((minY + maxBottom) / 2 - r.h / 2);
        if (mode === 'left')   x = minX;
        if (mode === 'right')  x = maxRight - r.w;
        if (mode === 'center') x = Math.round((minX + maxRight) / 2 - r.w / 2);
        return { ...r, x, y };
      });

      // Check for pairwise overlaps between the normally aligned targets
      let hasOverlap = false;
      for (let i = 0; i < targets.length; i++) {
        for (let j = i + 1; j < targets.length; j++) {
          const a = targets[i], b = targets[j];
          if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) {
            hasOverlap = true;
            break;
          }
        }
        if (hasOverlap) break;
      }

      // If they would overlap, recalculate targets using auto-spacing
      if (hasOverlap) {
        if (mode === 'left' || mode === 'center' || mode === 'right') {
          const sorted = [...rects].sort((a, b) => (a.y + a.h / 2) - (b.y + b.h / 2));
          const centerX = Math.round((minX + maxRight) / 2);
          let currentY = minY;
          targets = sorted.map((r) => {
            let x = r.x;
            if (mode === 'left')   x = minX;
            if (mode === 'right')  x = maxRight - r.w;
            if (mode === 'center') x = centerX - Math.round(r.w / 2);
            const y = currentY;
            currentY = y + r.h + 20; // 20px gap
            return { ...r, x, y };
          });
        } else {
          const sorted = [...rects].sort((a, b) => (a.x + a.w / 2) - (b.x + b.w / 2));
          const centerY = Math.round((minY + maxBottom) / 2);
          let currentX = minX;
          targets = sorted.map((r) => {
            let y = r.y;
            if (mode === 'top')    y = minY;
            if (mode === 'bottom') y = maxBottom - r.h;
            if (mode === 'middle') y = centerY - Math.round(r.h / 2);
            const x = currentX;
            currentX = x + r.w + 20; // 20px gap
            return { ...r, x, y };
          });
        }
      }

      // Check against non-selected tiles. Since they are auto-spaced,
      // selected tiles will never overlap each other pairwise.
      for (const t of targets) {
        const neighbor = this._wallCollidingNeighbor(t.id, t.x, t.y, this._wallSelection);
        if (neighbor) {
          fb.className = 'feedback err';
          fb.textContent = `Can't align: "${t.title}" would overlap "${neighbor.title}". Move them apart first.`;
          fb.style.display = 'block';
          setTimeout(() => { fb.style.display = 'none'; }, 5000);
          return;
        }
      }

      const canvas = this.shadowRoot.getElementById('wall-canvas');
      for (const t of targets) {
        this._wallPlacements[t.id] = { x: t.x, y: t.y };
        const tileEl = this._wallTileEl(canvas, t.id);
        if (tileEl) {
          tileEl.style.left = `${t.x}px`;
          tileEl.style.top  = `${t.y}px`;
        }
      }
      this._scheduleWallLayoutSave();
    }

    _alignWallToGrid() {
      const entryIds = Object.keys(this._wallPlacements);
      if (!entryIds.length) return;

      const sorted = entryIds
        .map(id => {
          const pos = this._wallPlacements[id];
          const frame = this._frames.find(f => f.entryId === id);
          return { id, x: pos.x, y: pos.y, frame };
        })
        .filter(item => item.frame)
        .sort((a, b) => {
          if (Math.abs(a.y - b.y) > 40) {
            return a.y - b.y;
          }
          return a.x - b.x;
        });

      const newPlacements = {};
      const GRID = 20;
      const MARGIN_LEFT = 40;
      const MARGIN_TOP = 40;
      const MAX_PER_ROW = 4;

      // Row height comes from each row's real tallest tile (_wallTileDims),
      // not a fixed constant -- a physically large panel (e.g. 31.5", which
      // renders far taller on canvas than the old 160px assumed) would
      // otherwise overlap the row placed below it. Mirrors walls.py's
      // WallManager._row_y fix for the same bug in server-side
      // auto-placement (GH: "align wall to grid" not resolving overlaps).
      let y = MARGIN_TOP;
      for (let row = 0; row * MAX_PER_ROW < sorted.length; row++) {
        const rowItems = sorted.slice(row * MAX_PER_ROW, (row + 1) * MAX_PER_ROW);
        let x = MARGIN_LEFT;
        let rowHeight = 0;
        for (const item of rowItems) {
          const dims = this._wallTileDims(item.frame);
          newPlacements[item.id] = { x, y };
          x = Math.ceil((x + dims.width) / GRID) * GRID + GRID;
          rowHeight = Math.max(rowHeight, dims.height);
        }
        y += rowHeight + GRID;
      }

      const canvas = this.shadowRoot.getElementById('wall-canvas');
      for (const [id, pos] of Object.entries(newPlacements)) {
        this._wallPlacements[id] = pos;
        const tileEl = this._wallTileEl(canvas, id);
        if (tileEl) {
          tileEl.style.left = `${pos.x}px`;
          tileEl.style.top  = `${pos.y}px`;
        }
      }
      this._scheduleWallLayoutSave();
    }

    // Empty the send model in one click: every frame gets an explicit ''
    // pending entry (the same "cleared" sentinel the per-tile ✕ uses), which
    // overrides the selected scene's mappings in _wallEffectiveMapping. The
    // physical frames are untouched until something is actually sent.
    _clearAllWallAssignments() {
      for (const frame of this._frames) {
        this._wallPendingMappings[frame.entryId] = '';
      }
      this._renderWallCanvas();
      const fb = this.shadowRoot.getElementById('wall-scene-fb');
      fb.className = 'feedback ok';
      fb.textContent = '✕ Cleared all assignments — the frames themselves are untouched.';
      fb.style.display = 'block';
      setTimeout(() => { fb.style.display = 'none'; }, 4000);
    }

    async _loadWalls() {
      try {
        const resp = await fetch('/api/digital_frames/walls', { headers: this._authHeaders() });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const result = await resp.json();
        this._walls = result.walls || [];
        return true;
      } catch (err) {
        console.error('[fraimic-panel] walls load failed:', err);
        this._walls = [];
        return false;
      }
    }

    _activeWall() {
      return this._walls.find(w => w.wall_id === this._activeWallId) || null;
    }

    _defaultWall() {
      return this._walls.find(w => w.kind === 'default') || null;
    }

    _renderWallsSubview() {
      this._renderWallStrip();
      this._renderWallScenePicker();
      this._renderWallCanvas();
    }

    _renderWallStrip() {
      const strip = this.shadowRoot.getElementById('wall-strip');
      if (!strip) return;
      strip.innerHTML = '';

      const tileLayouts = {
        0: [],
        1: [{x:22,y:8,w:36,h:30,rot:0}],
        2: [{x:8,y:10,w:26,h:30,rot:-1},{x:44,y:8,w:24,h:22,rot:1}],
        3: [{x:4,y:10,w:22,h:28,rot:-1},{x:30,y:6,w:20,h:26,rot:0.5},{x:54,y:10,w:18,h:24,rot:-0.8}],
        4: [{x:2,y:12,w:18,h:24,rot:-1.2},{x:23,y:8,w:16,h:22,rot:0.5},{x:42,y:10,w:18,h:26,rot:-0.5},{x:62,y:12,w:12,h:18,rot:1}],
      };
      const fills = [
        'linear-gradient(135deg,#7ec8c8,#a8d8b0)',
        'linear-gradient(135deg,#e8c4a0,#d4a0c0)',
        'linear-gradient(135deg,#a0b8d8,#c8b0e8)',
        'linear-gradient(135deg,#d8c0a0,#b8d0b0)',
        'linear-gradient(135deg,#c8a0b8,#d0c8a0)',
      ];

      const sorted = [...this._walls].sort((a,b) => {
        if (a.kind==='default') return -1;
        if (b.kind==='default') return 1;
        return (a.created_at||0)-(b.created_at||0);
      });

      sorted.forEach(wall => {
        const isActive = wall.wall_id === this._activeWallId;
        const frameCount = Object.keys(wall.placements || {}).length;
        const layoutCount = Math.min(frameCount, 4);
        const layout = tileLayouts[layoutCount] || tileLayouts[4];

        const tile = document.createElement('div');
        tile.className = 'wall-pick-tile' + (isActive ? ' active' : '');

        const mini = document.createElement('div');
        mini.className = 'wall-pick-mini';
        layout.forEach((pos, i) => {
          const fr = document.createElement('div');
          fr.className = 'wall-pick-frame';
          fr.style.cssText = `left:${pos.x}px;top:${pos.y}px;width:${pos.w}px;height:${pos.h}px;--base-rot:${pos.rot}deg;background:${fills[i%fills.length]}`;
          mini.appendChild(fr);
        });

        const name = document.createElement('div');
        name.className = 'wall-pick-name';
        name.textContent = wall.name;

        const count = document.createElement('div');
        count.className = 'wall-pick-count';
        count.textContent = `${frameCount} frame${frameCount!==1?'s':''}`;

        tile.appendChild(mini);
        tile.appendChild(name);
        tile.appendChild(count);

        tile.addEventListener('click', () => this._openWall(wall.wall_id));
        strip.appendChild(tile);
      });

      // Keep delete button logic (was driven by select value)
      const active = this._activeWall();
      this.shadowRoot.getElementById('wall-delete-btn').style.display =
        (active && active.kind !== 'default') ? '' : 'none';
    }

    _setActiveWall(wallId) {
      // With the backend-guaranteed default wall there's no "no wall"
      // state anymore -- fall back to it instead of an unsaveable draft.
      let wall = wallId && this._walls.find(w => w.wall_id === wallId);
      if (!wall) wall = this._defaultWall() || this._walls[0] || null;
      this._activeWallId = wall ? wall.wall_id : null;
      // Deep-copy so in-progress canvas edits never mutate this._walls
      // directly -- the local record only updates when a save round-trips.
      this._wallPlacements = wall ? JSON.parse(JSON.stringify(wall.placements || {})) : {};
      this._wallExcluded = wall ? [...(wall.excluded || [])] : [];
      this._wallActiveSceneId = null;
      this._wallPendingMappings = {};
      this._wallPendingPickAlbum = {};
      this._wallSelection = new Set();
      // A wallpaper edit's rect is expressed in the previous wall's canvas
      // coordinates and only makes sense against its frames -- clear it
      // rather than carry stale positioning into a different wall (staying
      // in wallpaper *mode*, if that's where the user was, just prompts
      // for a fresh image on this wall).
      this._wallWallpaperEdit = null;
      if (wall && wall.kind === 'default') {
        this._defaultWallOriginalPlacements = JSON.parse(JSON.stringify(wall.placements || {}));
      } else {
        this._defaultWallOriginalPlacements = null;
      }
      return wall;
    }

    _openWall(wallId) {
      this._setActiveWall(wallId);
      this._renderWallsSubview();
      this._updateWallOfferBanner();
    }

    async _createWall() {
      const name = window.prompt('Name this wall (e.g. "Living Room"):');
      if (!name || !name.trim()) return;

      const fb = this.shadowRoot.getElementById('wall-fb');
      try {
        const resp = await fetch('/api/digital_frames/walls', {
          method: 'POST',
          headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: name.trim(), placements: {} }),
        });
        const result = await resp.json().catch(() => ({}));
        if (!resp.ok || !result.success) {
          throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
        }
        fb.style.display = 'none';
        await this._loadWalls();
        this._openWall(result.wall.wall_id);
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Couldn't create wall: ${err.message}`;
        fb.style.display = 'block';
      }
    }

    async _deleteWall() {
      const wall = this._walls.find(w => w.wall_id === this._activeWallId);
      if (!wall) return;
      if (!window.confirm(`Delete wall "${wall.name}"? This can't be undone.`)) return;

      const fb = this.shadowRoot.getElementById('wall-fb');
      try {
        const resp = await fetch(`/api/digital_frames/walls/${wall.wall_id}`, {
          method: 'DELETE', headers: this._authHeaders(),
        });
        const result = await resp.json().catch(() => ({}));
        if (!resp.ok || !result.success) {
          throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
        }
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Delete failed: ${err.message}`;
        fb.style.display = 'block';
        return;
      }
      await this._loadWalls();
      // Land on the default wall -- it always exists.
      this._openWall(null);
    }

    // A frame tile's on-canvas size, aspect-ratio-correct and orientation-
    // aware, and scaled to the panel's true physical size (see
    // WALL_PX_PER_INCH above) -- the panel twin of walls.py's tile_dims().
    // A truly unrecognized/missing size label (not a known driver, not a
    // numeric diagonal) has no physical size to go on, so it falls back to
    // the original longest-pixel-edge formula as-is.
    _wallTileDims(frame) {
      let w = (frame && frame.width) || 1200;
      let h = (frame && frame.height) || 1600;
      const orientation = frame && frame.orientation;
      if (orientation === 'portrait' && w > h) { const t = w; w = h; h = t; }
      if (orientation === 'landscape' && h > w) { const t = w; w = h; h = t; }

      const diagonalIn = _wallParseDiagonalInches(frame && frame.size);
      if (diagonalIn == null) {
        const scale = WALL_TILE_TARGET_LONGEST / Math.max(w, h);
        return { width: Math.round(w * scale), height: Math.round(h * scale) };
      }
      const [widthIn, heightIn] = _wallPhysicalDimsInches(diagonalIn, w, h);
      return {
        width: Math.round(widthIn * WALL_PX_PER_INCH),
        height: Math.round(heightIn * WALL_PX_PER_INCH),
      };
    }

    // Would placing entryId's tile at (x, y) overlap any other placed tile?
    // Strict AABB overlap -- tiles sharing an edge at a grid boundary are
    // legal, so a tight gallery layout is still possible. `ignoreIds` (a
    // Set) skips tiles that are moving together with this one: a group
    // translation preserves relative positions, so members can never newly
    // collide with each other -- only with outsiders.
    _wallCollidesAt(entryId, x, y, ignoreIds = null) {
      return this._wallCollidingNeighbor(entryId, x, y, ignoreIds) !== null;
    }

    // Same check, but returns the first overlapped neighbor's frame (or
    // null) so alignment rejections can say WHO would overlap.
    _wallCollidingNeighbor(entryId, x, y, ignoreIds = null) {
      const frame = this._frames.find(f => f.entryId === entryId);
      const dims = this._wallTileDims(frame);
      for (const [otherId, pos] of Object.entries(this._wallPlacements)) {
        if (otherId === entryId) continue;
        if (ignoreIds && ignoreIds.has(otherId)) continue;
        const otherFrame = this._frames.find(f => f.entryId === otherId);
        if (!otherFrame) continue;
        const otherDims = this._wallTileDims(otherFrame);
        if (
          x < pos.x + otherDims.width && pos.x < x + dims.width
          && y < pos.y + otherDims.height && pos.y < y + dims.height
        ) {
          return otherFrame;
        }
      }
      return null;
    }

    // #wall-canvas's sole child and the one thing CSS-scaled for zoom --
    // created lazily on first render, then reused (only its own children
    // are torn down/rebuilt per render, same as #wall-canvas used to be).
    _wallZoomLayer() {
      const canvas = this.shadowRoot.getElementById('wall-canvas');
      let layer = canvas.querySelector('.wall-zoom-layer');
      if (!layer) {
        layer = document.createElement('div');
        layer.className = 'wall-zoom-layer';
        canvas.appendChild(layer);
      }
      return layer;
    }

    // Screen (pointer event clientX/Y) -> logical wall-canvas px, the same
    // space _wallPlacements / tile_dims / _wallWallpaperEdit all use.
    // Shared by every drag/marquee/wallpaper-pan conversion so zoom only
    // had to be taught to one place.
    _wallToLogical(clientX, clientY) {
      const canvas = this.shadowRoot.getElementById('wall-canvas');
      const rect = canvas.getBoundingClientRect();
      const zoom = this._wallZoom;
      return {
        x: (clientX - rect.left + canvas.scrollLeft) / zoom,
        y: (clientY - rect.top + canvas.scrollTop) / zoom,
      };
    }

    // -------------------------------------------------------------------
    // Canvas zoom (view-only, per-session -- never saved with the layout)
    // -------------------------------------------------------------------

    _applyWallZoom() {
      this._wallZoomLayer().style.transform = `scale(${this._wallZoom})`;
      const label = this.shadowRoot.getElementById('wall-zoom-label');
      if (label) label.textContent = `${Math.round(this._wallZoom * 100)}%`;
    }

    // Sets zoom clamped to [WALL_ZOOM_MIN, WALL_ZOOM_MAX], keeping the
    // logical point currently under (anchorClientX, anchorClientY) fixed
    // on screen -- zoom-to-cursor for the wheel, viewport center for the
    // +/-/Reset buttons (anchor omitted).
    _wallSetZoom(newZoom, anchorClientX, anchorClientY) {
      const canvas = this.shadowRoot.getElementById('wall-canvas');
      const clamped = Math.round(Math.min(WALL_ZOOM_MAX, Math.max(WALL_ZOOM_MIN, newZoom)) * 100) / 100;
      if (clamped === this._wallZoom) return;
      const rect = canvas.getBoundingClientRect();
      const ax = anchorClientX == null ? rect.left + rect.width / 2 : anchorClientX;
      const ay = anchorClientY == null ? rect.top + rect.height / 2 : anchorClientY;
      const before = this._wallToLogical(ax, ay);
      this._wallZoom = clamped;
      this._applyWallZoom();
      canvas.scrollLeft = before.x * clamped - (ax - rect.left);
      canvas.scrollTop  = before.y * clamped - (ay - rect.top);
    }

    _wallZoomStep(direction) {
      this._wallSetZoom(this._wallZoom + direction * WALL_ZOOM_STEP);
    }

    _wallZoomReset() {
      this._wallSetZoom(1);
    }

    // Ctrl/Cmd + wheel zooms, centered on the cursor. Plain wheel (and
    // trackpad two-finger scroll) is untouched -- it already pans natively
    // via #wall-canvas's own overflow:auto scrolling.
    _onWallWheel(e) {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? (1 + WALL_ZOOM_STEP) : 1 / (1 + WALL_ZOOM_STEP);
      this._wallSetZoom(this._wallZoom * factor, e.clientX, e.clientY);
    }

    // -------------------------------------------------------------------
    // Canvas pan: spacebar + left-drag, middle-mouse-button drag, or a
    // two-finger touch drag. Deliberately not plain left-drag on empty
    // canvas, which already means rubber-band multi-select (_wallBeginMarquee).
    // -------------------------------------------------------------------

    _onWallSpaceKeydown(e) {
      if (e.code !== 'Space' || e.repeat || this._activeTab !== 'walls') return;
      const target = (e.composedPath && e.composedPath()[0]) || e.target;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'
          || target.tagName === 'SELECT' || target.isContentEditable)) return;
      this._wallSpaceHeld = true;
      e.preventDefault(); // don't let the page scroll on spacebar
    }

    _onWallSpaceKeyup(e) {
      if (e.code === 'Space') this._wallSpaceHeld = false;
    }

    // Registered first on #wall-canvas (before _wallBeginMarquee), so a
    // two-finger touch's pointerdown can claim the gesture for panning via
    // stopImmediatePropagation before the marquee/tile-drag handlers ever
    // see it.
    _wallMaybeBeginPan(e) {
      if (e.pointerType === 'touch') {
        this._wallActiveTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this._wallActiveTouches.size === 2) {
          e.stopImmediatePropagation();
          e.preventDefault();
          this._wallCancelInProgressDrag();
          if (this._wallMarquee) {
            this._wallMarquee.box.remove();
            this._wallMarquee = null;
          }
          this._wallBeginPan(e, true);
        }
        return;
      }
      if (e.button === 1 || (e.button === 0 && this._wallSpaceHeld)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        this._wallBeginPan(e, false);
      }
    }

    _wallBeginPan(e, twoFinger) {
      const canvas = this.shadowRoot.getElementById('wall-canvas');
      this._wallPanState = {
        twoFinger,
        startScrollLeft: canvas.scrollLeft,
        startScrollTop: canvas.scrollTop,
        startX: e.clientX,
        startY: e.clientY,
        centroidX: null,
        centroidY: null,
      };
      canvas.classList.add('panning');
      window.addEventListener('pointermove', this._onWallPanPointerMove, { signal: this._abort.signal });
      window.addEventListener('pointerup', this._onWallPanPointerUp, { signal: this._abort.signal });
      window.addEventListener('pointercancel', this._onWallPanPointerUp, { signal: this._abort.signal });
    }

    _onWallPanPointerMove(e) {
      const pan = this._wallPanState;
      if (!pan) return;
      const canvas = this.shadowRoot.getElementById('wall-canvas');
      if (pan.twoFinger) {
        if (!this._wallActiveTouches.has(e.pointerId)) return;
        this._wallActiveTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        // Centroid of every tracked touch -- averaging both fingers keeps
        // the pan smooth even if they move at slightly different speeds.
        const pts = [...this._wallActiveTouches.values()];
        const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
        const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
        if (pan.centroidX == null) {
          pan.centroidX = cx;
          pan.centroidY = cy;
          return;
        }
        canvas.scrollLeft -= (cx - pan.centroidX);
        canvas.scrollTop  -= (cy - pan.centroidY);
        pan.centroidX = cx;
        pan.centroidY = cy;
        return;
      }
      canvas.scrollLeft = pan.startScrollLeft - (e.clientX - pan.startX);
      canvas.scrollTop  = pan.startScrollTop  - (e.clientY - pan.startY);
    }

    _onWallPanPointerUp(e) {
      if (e.pointerType === 'touch') this._wallActiveTouches.delete(e.pointerId);
      if (this._wallActiveTouches.size >= 2) return; // still panning with the remaining touches
      if (!this._wallPanState) return;
      window.removeEventListener('pointermove', this._onWallPanPointerMove);
      window.removeEventListener('pointerup', this._onWallPanPointerUp);
      window.removeEventListener('pointercancel', this._onWallPanPointerUp);
      const canvas = this.shadowRoot.getElementById('wall-canvas');
      canvas.classList.remove('panning');
      this._wallPanState = null;
    }

    // The canvas position a drag would snap to if dropped at the pointer's
    // current location -- one shared implementation for the actual drop
    // (_onWallPointerUp) and the ghost's live collision hint. Zoom-aware:
    // a palette drop centers on the cursor's logical position; a placed
    // tile's reposition uses the screen-pixel delta since its drag start,
    // scaled back down to logical px (_wallZoom > 1 means the same screen
    // movement covers fewer logical px).
    _wallSnapCandidate(drag, clientX, clientY) {
      const zoom = this._wallZoom;
      const rawX = drag.kind === 'palette'
        ? (this._wallToLogical(clientX, clientY).x - drag.dims.width / 2)
        : (drag.startLeft + (clientX - drag.startClientX) / zoom);
      const rawY = drag.kind === 'palette'
        ? (this._wallToLogical(clientX, clientY).y - drag.dims.height / 2)
        : (drag.startTop + (clientY - drag.startClientY) / zoom);
      const GRID = 20;
      return {
        x: Math.max(0, Math.round(rawX / GRID) * GRID),
        y: Math.max(0, Math.round(rawY / GRID) * GRID),
      };
    }

    // Single select (entryId) or clear (null) -- the plain-click behavior.
    _wallSelectTile(entryId) {
      this._wallSetSelection(entryId ? [entryId] : [], entryId);
    }

    // Replace the whole selection. `focusId` (when given and selected)
    // pulls keyboard focus onto that tile. Without this, focus stays
    // wherever it was -- in real HA that's usually the sidebar's list item
    // (our pointerdown preventDefault blocks the normal click-focus
    // transfer), and the sidebar's own arrow-key navigation eats the nudge
    // keys before they reach us.
    _wallSetSelection(entryIds, focusId = null) {
      this._wallSelection = new Set(entryIds);
      const canvas = this.shadowRoot.getElementById('wall-canvas');
      if (!canvas) return;
      if (focusId === null && this._wallSelection.size) {
        focusId = entryIds[0];
      }
      for (const tile of canvas.querySelectorAll('.wall-tile')) {
        const isSelected = this._wallSelection.has(tile.dataset.entryId);
        tile.classList.toggle('selected', isSelected);
        if (isSelected && tile.dataset.entryId === focusId) {
          tile.focus({ preventScroll: true });
        }
      }
      const deck = this.shadowRoot.getElementById('wall-frame-deck');
      if (deck) {
        for (const card of deck.querySelectorAll('.wall-deck-card')) {
          card.classList.toggle('selected', this._wallSelection.has(card.dataset.entryId));
        }
      }
      this._updateWallAlignToolbar();
    }

    // Shift/Ctrl/Cmd-click: toggle one tile in and out of the selection
    // without disturbing the rest (and without opening the image picker).
    _wallToggleSelection(entryId) {
      const next = new Set(this._wallSelection);
      if (next.has(entryId)) next.delete(entryId);
      else next.add(entryId);
      this._wallSetSelection([...next], next.has(entryId) ? entryId : null);
    }

    // The align toolbar only makes sense for 2+ tiles -- it appears with
    // the selection and disappears with it.
    _updateWallAlignToolbar() {
      const bar = this.shadowRoot.getElementById('wall-align-toolbar');
      if (!bar) return;
      const count = [...this._wallSelection].filter(id => id in this._wallPlacements).length;
      bar.style.display = count >= 2 ? 'flex' : 'none';
      const label = this.shadowRoot.getElementById('wall-align-count');
      if (label) label.textContent = `${count} frames selected — align:`;
    }

    _onWallKeydown(e) {
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Escape'].includes(e.key)) return;
      if (this._activeTab !== 'walls') return;
      // Never steal keys from form fields.
      const target = e.composedPath ? e.composedPath()[0] : e.target;
      const tag = target && target.tagName;
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) return;

      if (e.key === 'Escape') {
        // Escape dismisses the topmost thing: the image picker first (it
        // has no key handling of its own -- without this, Escape after a
        // tile click cleared the selection while the picker stayed open,
        // and the arrow keys then read as completely dead), then the tile
        // selection.
        const picker = this.shadowRoot.getElementById('wall-image-picker-overlay');
        if (picker && picker.style.display === 'block') {
          this._closeWallImagePicker();
          return;
        }
        this._wallSelectTile(null);
        return;
      }

      const ids = [...this._wallSelection].filter(id => id in this._wallPlacements);
      if (!ids.length) return;
      for (const overlay of this.shadowRoot.querySelectorAll('.modal-overlay, .editor-overlay')) {
        if (overlay.style.display && overlay.style.display !== 'none') return;
      }

      e.preventDefault();
      const GRID = 20;
      let dx = 0, dy = 0;
      if (e.key === 'ArrowLeft')  dx = -GRID;
      if (e.key === 'ArrowRight') dx = GRID;
      if (e.key === 'ArrowUp')    dy = -GRID;
      if (e.key === 'ArrowDown')  dy = GRID;

      // The whole selection moves as one, all-or-nothing: any tile hitting
      // the canvas edge or a non-selected neighbor blocks the nudge (a
      // nudge into a neighbor is a no-op, never a shove). Selected tiles
      // can't newly collide with each other -- the translation preserves
      // their relative positions -- so they're skipped in the check.
      const candidates = ids.map(id => ({
        id,
        x: this._wallPlacements[id].x + dx,
        y: this._wallPlacements[id].y + dy,
      }));
      for (const c of candidates) {
        if (c.x < 0 || c.y < 0) return;
        if (this._wallCollidesAt(c.id, c.x, c.y, this._wallSelection)) return;
      }

      const canvas = this.shadowRoot.getElementById('wall-canvas');
      for (const c of candidates) {
        this._wallPlacements[c.id] = { x: c.x, y: c.y };
        const tileEl = this._wallTileEl(canvas, c.id);
        if (tileEl) {
          tileEl.style.left = `${c.x}px`;
          tileEl.style.top  = `${c.y}px`;
        }
      }
      this._scheduleWallLayoutSave();
    }

    _renderWallCanvas() {
      const palette = this.shadowRoot.getElementById('wall-palette');
      const canvas  = this.shadowRoot.getElementById('wall-canvas');
      const zoomLayer = this._wallZoomLayer();

      const placedEntryIds = new Set(Object.keys(this._wallPlacements));
      const unplaced = this._frames.filter(f => !placedEntryIds.has(f.entryId));

      palette.innerHTML = '';
      if (!unplaced.length) {
        palette.innerHTML = '<div style="font-size:12px;color:var(--secondary-text-color);padding:6px">All frames placed.</div>';
      } else {
        for (const frame of unplaced) {
          const item = document.createElement('div');
          item.className = 'wall-palette-item';
          item.dataset.entryId = frame.entryId;

          const mapping = this._wallEffectiveMapping(frame.entryId);
          const isSkill = mapping && typeof mapping === 'object' && mapping.type === 'skill';
          if (isSkill) {
            const skill = (this._skills || []).find(s => s.skill_id === mapping.skill_id);
            item.style.display = 'flex';
            item.style.alignItems = 'center';
            item.style.gap = '8px';
            item.style.cursor = 'grab';
            item.innerHTML = `
              <div class="wall-palette-thumb">${this._skillIcon(skill ? skill.content_mode : null)}</div>
              <div style="flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${this._esc(frame.title)}</div>
            `;
          } else if (mapping) {
            item.style.display = 'flex';
            item.style.alignItems = 'center';
            item.style.gap = '8px';
            item.style.cursor = 'grab';
            item.innerHTML = `
              <div class="wall-palette-thumb">🖼</div>
              <div style="flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${this._esc(frame.title)}</div>
            `;
            this._loadThumbnail(this._wallMappingImageId(mapping), item.querySelector('.wall-palette-thumb'));
          } else {
            item.textContent = frame.title;
          }

          item.addEventListener('pointerdown', (e) => this._wallBeginDrag(e, frame.entryId, 'palette'));
          palette.appendChild(item);
        }
      }

      zoomLayer.innerHTML = '';
      canvas.classList.toggle('wallpaper-mode', this._wallWallpaperMode);
      if (this._wallWallpaperMode) {
        this._renderWallWallpaperTiles(zoomLayer);
        this._renderWallFrameDeck();
        this._updateWallSaveToSceneAvailability();
        this._updateWallAlignToolbar();
        if (this._hass) this._tickAllStatus();
        return;
      }

      // Read-only preview of the active scene's own wallpaper (if any):
      // the exact same "one absolutely-positioned background div behind
      // transparent frame windows" trick _renderWallWallpaperTiles uses
      // while editing, so a loaded wallpaper scene's tiles show their own
      // correct slice here too instead of each independently fetching and
      // showing the full, uncropped background (see _wallMappingImageId).
      // Not draggable -- panning/zooming only happens in wallpaper-editing
      // mode via the Wallpaper button.
      const wallpaper = this._wallActiveWallpaper();
      if (wallpaper) {
        const bg = document.createElement('div');
        bg.className = 'wall-wallpaper-bg';
        bg.style.left = `${wallpaper.x}px`;
        bg.style.top = `${wallpaper.y}px`;
        bg.style.width = `${wallpaper.width}px`;
        bg.style.height = `${wallpaper.height}px`;
        bg.style.pointerEvents = 'none';
        bg.style.cursor = 'default';
        const imgWrap = document.createElement('div');
        imgWrap.style.cssText = 'width:100%;height:100%';
        this._loadThumbnail(wallpaper.image_id, imgWrap);
        bg.appendChild(imgWrap);
        zoomLayer.appendChild(bg);
      }

      for (const entryId of Object.keys(this._wallPlacements)) {
        const frame = this._frames.find(f => f.entryId === entryId);
        if (!frame) continue; // frame removed/reconfigured since this wall was laid out
        const pos  = this._wallPlacements[entryId];
        const dims = this._wallTileDims(frame);

        const tile = document.createElement('div');
        tile.className = 'wall-tile';
        tile.dataset.entryId = entryId;
        tile.style.left   = `${pos.x}px`;
        tile.style.top    = `${pos.y}px`;
        tile.style.width  = `${dims.width}px`;
        tile.style.height = `${dims.height}px`;
        tile.title = frame.title;
        // Focusable so _wallSelectTile can move keyboard focus here (out
        // of HA's sidebar) -- and for plain keyboard/tab accessibility.
        tile.tabIndex = 0;
        if (this._wallSelection.has(entryId)) tile.classList.add('selected');
        zoomLayer.appendChild(tile);

        this._renderWallTileContent(tile, entryId, frame);

        // Footer: the frame's name and live status.
        const footer = document.createElement('div');
        footer.className = 'wall-tile-footer';
        const nameEl = document.createElement('span');
        nameEl.className = 'wall-tile-name';
        nameEl.textContent = frame.title;
        footer.appendChild(nameEl);
        const statusEl = document.createElement('span');
        statusEl.className = 'wall-tile-status';
        statusEl.dataset.statusEntity = frame.entityId;
        footer.appendChild(statusEl);
        tile.appendChild(footer);

        // Hover overlay with 4 corner quadrants (Admin only)
        if (this._isAdmin()) {
          const overlay = document.createElement('div');
          overlay.className = 'wall-tile-hover-overlay';

          const qSelect = document.createElement('div');
          qSelect.className = 'wall-tile-quadrant';
          qSelect.dataset.action = 'select-image';
          qSelect.title = 'Select image';
          qSelect.innerHTML = `
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
              <circle cx="8.5" cy="8.5" r="1.5"/>
              <polyline points="21 15 16 10 5 21"/>
            </svg>
          `;
          qSelect.addEventListener('click', (e) => {
            if (e.shiftKey || e.ctrlKey || e.metaKey) return;
            e.stopPropagation();
            this._wallSelectTile(entryId);
            this._openWallImagePicker(entryId);
          });

          const qRemove = document.createElement('div');
          qRemove.className = 'wall-tile-quadrant';
          qRemove.dataset.action = 'remove-tile';
          qRemove.title = 'Remove frame from wall';
          qRemove.innerHTML = `
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"/>
              <line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          `;
          qRemove.addEventListener('click', (e) => {
            if (e.shiftKey || e.ctrlKey || e.metaKey) return;
            e.stopPropagation();
            this._removeTileFromWall(entryId);
          });

          const qInfo = document.createElement('div');
          qInfo.className = 'wall-tile-quadrant';
          qInfo.dataset.action = 'info';
          qInfo.title = 'Frame information';
          qInfo.innerHTML = `
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="10"/>
              <line x1="12" y1="16" x2="12" y2="12"/>
              <line x1="12" y1="8" x2="12.01" y2="8"/>
            </svg>
          `;
          qInfo.addEventListener('click', (e) => {
            if (e.shiftKey || e.ctrlKey || e.metaKey) return;
            e.stopPropagation();
            this._openFrameSettingsMenu(frame);
          });

          const qConfig = document.createElement('div');
          qConfig.className = 'wall-tile-quadrant';
          qConfig.dataset.action = 'configure';
          qConfig.title = 'Configure frame';
          qConfig.innerHTML = `
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="3"/>
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
            </svg>
          `;
          qConfig.addEventListener('click', (e) => {
            if (e.shiftKey || e.ctrlKey || e.metaKey) return;
            e.stopPropagation();
            this._openFrameConfigureFlow(frame);
          });

          overlay.appendChild(qSelect);
          overlay.appendChild(qRemove);
          overlay.appendChild(qInfo);
          overlay.appendChild(qConfig);
          tile.appendChild(overlay);
        }

        tile.addEventListener('pointerdown', (e) => this._wallBeginDrag(e, entryId, 'tile'));
      }

      this._renderWallFrameDeck();
      this._updateWallSaveToSceneAvailability();
      this._updateWallAlignToolbar();
      if (this._hass) this._tickAllStatus();
    }

    // Variant A Touch-First Frame Card Deck: renders one card per placed
    // frame on the active wall with its physical aspect-ratio bezel preview,
    // 3-state status pill (on frame / on deck / staged), live battery/online
    // telemetry, and explicit touch action buttons (replacing the hover-only
    // .wall-tile-hover-overlay quadrants on narrow/mobile viewports).
    _renderWallFrameDeck() {
      const deck = this.shadowRoot.getElementById('wall-frame-deck');
      if (!deck) return;
      deck.innerHTML = '';

      const modeling = !!this._wallActiveSceneId
        || Object.keys(this._wallPendingMappings).length > 0;

      for (const entryId of Object.keys(this._wallPlacements)) {
        const frame = this._frames.find(f => f.entryId === entryId);
        if (!frame) continue;

        const card = document.createElement('div');
        card.className = 'wall-deck-card';
        card.dataset.entryId = entryId;
        if (this._wallSelection.has(entryId)) card.classList.add('selected');

        const mapping = this._wallEffectiveMapping(entryId);
        const stagedThisSession =
          Object.prototype.hasOwnProperty.call(this._wallPendingMappings, entryId)
          && this._wallPendingMappings[entryId];
        const isSkill = mapping && typeof mapping === 'object' && mapping.type === 'skill';
        const mappedImageId = this._wallMappingImageId(mapping);
        const deckImageId = frame.queuedImageId || (frame.queued ? frame.lastImageId : null);

        let badgeKind = '';
        let badgeLabel = '';
        if (isSkill) {
          badgeKind = stagedThisSession ? 'staged' : 'skill';
          badgeLabel = stagedThisSession ? '🎨 Staged' : '✨ Live Content';
        } else if (mappedImageId) {
          badgeKind = stagedThisSession ? 'staged' : 'scene';
          badgeLabel = stagedThisSession ? '🎨 Staged' : '🎬 Scene';
        } else if (!modeling && frame.queued && (deckImageId || frame.hasThumbnail)) {
          badgeKind = 'ondeck';
          badgeLabel = '⏳ On Deck';
        } else if (!modeling && (frame.lastImageId || frame.hasThumbnail)) {
          badgeKind = 'onframe';
          badgeLabel = '🟢 On Frame';
        }

        const isPortrait = frame.orientation === 'portrait';
        const bezelW = isPortrait ? 68 : 96;
        const bezelH = isPortrait ? 96 : 68;
        const resLabel = frame.width && frame.height ? `${frame.width}×${frame.height}` : '';
        const orientLabel = frame.orientation || 'auto';

        card.innerHTML = `
          <div class="wall-deck-header">
            <div>
              <div class="wall-deck-title">${this._esc(frame.title)}</div>
              <div class="wall-deck-meta">
                <span>${this._esc([resLabel, orientLabel].filter(Boolean).join(' · '))}</span>
                <span class="wall-deck-status" data-deck-status-entity="${this._esc(frame.entityId || '')}"></span>
              </div>
            </div>
            ${badgeKind ? `<span class="wall-deck-badge" data-kind="${badgeKind}">${badgeLabel}</span>` : ''}
          </div>
          <div class="wall-deck-body">
            <div class="wall-deck-bezel" style="width:${bezelW}px;height:${bezelH}px">🖼</div>
            <div class="wall-deck-actions">
              <button class="btn-primary" data-deck-action="select-image">🖼 Change Art</button>
              <button class="btn-ghost" data-deck-action="crop">✂ Crop</button>
              ${this._isAdmin() ? `
                <button class="btn-ghost" data-deck-action="info">ℹ Info</button>
                <button class="btn-ghost" data-deck-action="configure">⚙ Configure</button>
              ` : ''}
            </div>
          </div>
        `;

        const bezel = card.querySelector('.wall-deck-bezel');
        if (isSkill) {
          const skill = (this._skills || []).find(s => s.skill_id === mapping.skill_id);
          bezel.innerHTML = `<div style="font-size:24px">${this._skillIcon(skill ? skill.content_mode : null)}</div>`;
        } else if (mappedImageId) {
          this._loadDeckThumbnail(mappedImageId, bezel);
        } else if (!modeling && frame.queued && deckImageId) {
          this._loadDeckThumbnail(deckImageId, bezel);
        } else if (!modeling && frame.queued && frame.hasThumbnail) {
          this._loadFrameThumbnail(frame.entryId, bezel);
        } else if (!modeling && frame.lastImageId) {
          this._loadDeckThumbnail(frame.lastImageId, bezel);
        } else if (!modeling && frame.hasThumbnail) {
          this._loadFrameThumbnail(frame.entryId, bezel);
        }

        const cropTargetId = mappedImageId || frame.lastImageId || null;
        const cropBtn = card.querySelector('[data-deck-action="crop"]');
        if (cropBtn) {
          cropBtn.disabled = !cropTargetId;
          cropBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this._openWallDeckCrop(entryId);
          });
        }

        const selectImgBtn = card.querySelector('[data-deck-action="select-image"]');
        if (selectImgBtn) {
          selectImgBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this._wallSelectTile(entryId);
            this._openWallImagePicker(entryId);
          });
        }

        const infoBtn = card.querySelector('[data-deck-action="info"]');
        if (infoBtn) {
          infoBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this._openFrameSettingsMenu(frame);
          });
        }

        const configBtn = card.querySelector('[data-deck-action="configure"]');
        if (configBtn) {
          configBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this._openFrameConfigureFlow(frame);
          });
        }

        deck.appendChild(card);
      }
    }

    async _openWallDeckCrop(entryId) {
      this._wallImagePickerEntryId = entryId;
      this._wallPickerSelectedFile = null;
      await this._cropFromWallPicker();
    }

    // -------------------------------------------------------------------
    // Wallpaper mode
    //
    // Not a second canvas implementation: _renderWallCanvas (above) just
    // branches to _renderWallWallpaperTiles instead of its normal per-tile
    // thumbnail loop. Every drag/marquee/collision helper elsewhere
    // (_wallBeginDrag, _onWallPointerUp, _wallSnapCandidate, ...) keeps
    // working completely unmodified, because it looks #wall-canvas up by
    // id and reads/writes this._wallPlacements -- the same wall record the
    // rest of the Walls tab edits. A "wallpaper" is not a separate entity:
    // saving one just creates/updates an ordinary Scene whose mappings are
    // image_crop entries sharing one image_id (see Scene.wallpaper in
    // scenes.py).
    //
    // The background image's rect (this._wallWallpaperEdit) is completely
    // independent of frame placement -- dragging a frame only changes
    // which part of that fixed rect its window reveals. Panning/resizing
    // the image is a separate pointer-drag interaction on the image layer
    // itself (_wallpaperImageBeginDrag), never a side effect of a frame
    // moving (an earlier version of this feature stretched the image to
    // fit the frames' bounding box, which resized/distorted it every time
    // a frame moved -- a real bug).
    // -------------------------------------------------------------------

    // Toggled by the "Wallpaper" button next to Align Wall to Grid. Seeds
    // the edit from the currently-active scene's stored transform if it
    // has one (see Scene.wallpaper); otherwise starts empty, prompting for
    // an image.
    _toggleWallWallpaperMode() {
      this._wallWallpaperMode = !this._wallWallpaperMode;
      if (this._wallWallpaperMode) {
        const scene = this._wallActiveSceneId
          && this._scenes.find(s => s.scene_id === this._wallActiveSceneId);
        this._wallWallpaperEdit = null;
        if (scene && scene.wallpaper) {
          this._loadWallWallpaperFromScene(scene);
        }
      }
      this._renderWallCanvas();
      this._updateWallWallpaperButton();
    }

    async _loadWallWallpaperFromScene(scene) {
      const wp = scene.wallpaper;
      if (!wp || !wp.image_id) return;
      let aspectRatio = wp.width / wp.height;
      try {
        aspectRatio = await this._wallpaperImageAspectRatio(wp.image_id);
      } catch (err) {
        // Fall back to the stored rect's own ratio -- still self-consistent.
      }
      this._wallWallpaperEdit = {
        imageId: wp.image_id,
        sceneId: scene.scene_id,
        sceneName: scene.name,
        x: wp.x, y: wp.y, width: wp.width, height: wp.height,
        aspectRatio,
      };
      this._renderWallCanvas();
    }

    _updateWallWallpaperButton() {
      const btn = this.shadowRoot.getElementById('wall-wallpaper-btn');
      if (!btn) return;
      btn.classList.toggle('active', this._wallWallpaperMode);
      btn.textContent = this._wallWallpaperMode ? '🖼 Exit Wallpaper' : '🖼 Wallpaper';
      const chooseBtn = this.shadowRoot.getElementById('wall-wallpaper-choose-btn');
      if (chooseBtn) chooseBtn.style.display = this._wallWallpaperMode ? '' : 'none';
      const hint = this.shadowRoot.getElementById('wall-wallpaper-hint');
      if (hint) hint.style.display = this._wallWallpaperMode ? '' : 'none';
    }

    // The wall's content bounding box in canvas px (min/max of every
    // placed tile's extent) -- used only to seed a sensible default
    // position/size the first time an image is chosen; never consulted
    // again afterward (that's the whole point -- see the section banner
    // above).
    _wallContentBoundingBox() {
      const entries = Object.keys(this._wallPlacements);
      if (!entries.length) return null;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const entryId of entries) {
        const frame = this._frames.find(f => f.entryId === entryId);
        if (!frame) continue;
        const pos = this._wallPlacements[entryId];
        const dims = this._wallTileDims(frame);
        minX = Math.min(minX, pos.x);
        minY = Math.min(minY, pos.y);
        maxX = Math.max(maxX, pos.x + dims.width);
        maxY = Math.max(maxY, pos.y + dims.height);
      }
      if (!isFinite(minX)) return null;
      return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
    }

    // Fetches (and caches on the edit state) the image's native aspect
    // ratio, via the same authenticated thumbnail blob _loadThumbnail uses
    // -- a plain <img src=API URL> would 401. Only the *ratio* matters
    // here, so a downscaled thumbnail is exactly as good as the original.
    async _wallpaperImageAspectRatio(imageId) {
      const resp = await fetch(`/api/digital_frames/library/image/${encodeURIComponent(imageId)}?thumb=480`, {
        headers: this._authHeaders(),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      try {
        return await new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img.naturalWidth / img.naturalHeight);
          img.onerror = () => reject(new Error('failed to decode image'));
          img.src = url;
        });
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    // Sets the wallpaper image, seeding a sensible default rect (fit to
    // the wall's current content bounding box, preserving native aspect
    // ratio) the first time an image is chosen for this editing session.
    // Picking a *different* image while editing an existing wallpaper
    // scene keeps editing that same scene (sceneId/sceneName carry over).
    async _selectWallWallpaperImage(imageId) {
      let aspectRatio = 1;
      try {
        aspectRatio = await this._wallpaperImageAspectRatio(imageId);
      } catch (err) {
        console.error('[fraimic-panel] Failed to read wallpaper image dimensions:', err);
      }
      const box = this._wallContentBoundingBox() || { minX: 40, minY: 40, width: 400, height: 300 };
      const height = box.height || 300;
      const width = height * aspectRatio;
      const centerX = box.minX + (box.width || 400) / 2;
      const centerY = box.minY + (box.height || 300) / 2;
      const prior = this._wallWallpaperEdit;
      this._wallWallpaperEdit = {
        imageId, aspectRatio,
        sceneId: (prior && prior.sceneId) || null,
        sceneName: (prior && prior.sceneName) || null,
        x: centerX - width / 2,
        y: centerY - height / 2,
        width, height,
      };
      this._closeWallWallpaperPicker();
      this._renderWallCanvas();
    }

    async _openWallWallpaperPicker() {
      const root = this.shadowRoot;
      const overlay = root.getElementById('wall-wallpaper-picker-overlay');
      const albumSelect = root.getElementById('wall-wallpaper-picker-album');
      if (!overlay || !albumSelect) return;

      if (!this._albums || !this._albums.length) await this._loadAlbums();
      albumSelect.innerHTML = '<option value="">All Photos</option>' +
        this._albums.map(a => `<option value="${this._esc(a.name)}">${this._esc(a.name)}</option>`).join('');
      albumSelect.value = '';

      overlay.style.display = 'flex';
      await this._loadWallWallpaperPickerImages();
    }

    // Separated from _openWallWallpaperPicker so the album <select> can
    // re-run just this part without reopening the modal or reloading the
    // album list -- same split as _loadWallImagePickerImages.
    async _loadWallWallpaperPickerImages() {
      const root = this.shadowRoot;
      const grid = root.getElementById('wall-wallpaper-picker-grid');
      const fb = root.getElementById('wall-wallpaper-picker-fb');
      const albumSelect = root.getElementById('wall-wallpaper-picker-album');
      if (!grid) return;
      fb.style.display = 'none';
      grid.innerHTML = '<div class="modal-file-summary">Loading photos…</div>';

      const album = albumSelect ? albumSelect.value : '';
      try {
        const url = album
          ? `/api/digital_frames/library/list?album=${encodeURIComponent(album)}&sort=uploaded_desc`
          : '/api/digital_frames/library/list?sort=uploaded_desc';
        const resp = await fetch(url, { headers: this._authHeaders() });
        const result = await resp.json();
        const images = result.images || [];
        grid.innerHTML = '';
        if (!images.length) {
          grid.innerHTML = album
            ? '<div class="modal-file-summary">No photos in this album yet.</div>'
            : '<div class="modal-file-summary">No photos in the library yet.</div>';
          return;
        }
        for (const image of images) {
          const cell = document.createElement('div');
          cell.className = 'image-picker-cell';
          cell.title = image.filename || '';
          // Reuses the per-frame picker's own cell/thumb classes -- their
          // `object-fit: cover` + centered sizing is what actually crops a
          // non-square source to a clean square thumbnail. A plain
          // unstyled div here (as an earlier version used) leaves the
          // fetched <img> at its natural (thumb=480) size with nothing
          // constraining it, so the cell's overflow:hidden just clips
          // whatever corner of the full-size image happens to land in the
          // top-left -- not a centered crop, an arbitrary one.
          cell.innerHTML = `<div class="image-picker-thumb">🖼</div>`;
          this._loadThumbnail(image.image_id, cell.querySelector('.image-picker-thumb'));
          cell.addEventListener('click', () => this._selectWallWallpaperImage(image.image_id));
          grid.appendChild(cell);
        }
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Failed to load library: ${err.message}`;
        fb.style.display = 'block';
      }
    }

    _closeWallWallpaperPicker() {
      const overlay = this.shadowRoot.getElementById('wall-wallpaper-picker-overlay');
      if (overlay) overlay.style.display = 'none';
    }

    // Renders the wallpaper skin into #wall-canvas: a background-image
    // layer at its own independent rect, plus one transparent, border-only,
    // draggable tile per placed frame -- no palette-thumbnail content,
    // since a wallpaper frame has no image of its own to assign (until an
    // image is chosen, a tile shows its own current on-frame thumbnail
    // instead, same as normal mode would).
    _renderWallWallpaperTiles(canvas) {
      const edit = this._wallWallpaperEdit;

      if (edit && edit.imageId) {
        const bg = document.createElement('div');
        bg.className = 'wall-wallpaper-bg';
        bg.style.left = `${edit.x}px`;
        bg.style.top = `${edit.y}px`;
        bg.style.width = `${edit.width}px`;
        bg.style.height = `${edit.height}px`;
        const imgWrap = document.createElement('div');
        imgWrap.style.cssText = 'width:100%;height:100%';
        // Authenticated fetch -> blob URL, cached -- a plain <img src=API
        // URL> would 401 (the library endpoint needs auth headers).
        this._loadThumbnail(edit.imageId, imgWrap);
        imgWrap.addEventListener('pointerdown', (e) => this._wallpaperImageBeginDrag(e, 'move'));
        bg.appendChild(imgWrap);

        const handle = document.createElement('div');
        handle.className = 'wall-wallpaper-resize-handle';
        handle.title = 'Drag to zoom (aspect ratio locked)';
        handle.addEventListener('pointerdown', (e) => this._wallpaperImageBeginDrag(e, 'resize'));
        bg.appendChild(handle);

        canvas.appendChild(bg);
      } else {
        const hint = document.createElement('div');
        hint.className = 'wall-wallpaper-empty-hint';
        hint.textContent = 'Choose an image above to use as this wall’s wallpaper';
        canvas.appendChild(hint);
      }

      const hasImage = !!(edit && edit.imageId);
      for (const entryId of Object.keys(this._wallPlacements)) {
        const frame = this._frames.find(f => f.entryId === entryId);
        if (!frame) continue;
        const pos = this._wallPlacements[entryId];
        const dims = this._wallTileDims(frame);

        const tile = document.createElement('div');
        tile.dataset.entryId = entryId;
        tile.style.left = `${pos.x}px`;
        tile.style.top = `${pos.y}px`;
        tile.style.width = `${dims.width}px`;
        tile.style.height = `${dims.height}px`;
        tile.title = frame.title;
        tile.tabIndex = 0;

        if (hasImage) {
          tile.className = 'wall-tile wall-wallpaper-tile';
          tile.innerHTML = `<div class="wall-wallpaper-tile-label">${this._esc(frame.title)}</div>`;
        } else {
          tile.className = 'wall-tile';
          tile.innerHTML = `
            <div class="wall-frame-thumb" style="width:100%;height:100%"></div>
            <div class="wall-wallpaper-tile-label">${this._esc(frame.title)}</div>
          `;
          this._loadFrameThumbnail(entryId, tile.querySelector('.wall-frame-thumb'));
        }
        if (this._wallSelection.has(entryId)) tile.classList.add('selected');
        tile.addEventListener('pointerdown', (e) => this._wallBeginDrag(e, entryId, 'tile'));
        canvas.appendChild(tile);
      }
    }

    // Pans (kind='move') or zooms (kind='resize', uniform + aspect-locked,
    // anchored at the image's top-left) the wallpaper image. A free-form
    // pointer drag like _wallBeginDrag's, but with no grid snap and no
    // collision detection -- the image can be panned/scaled anywhere,
    // including past the canvas's visible edges.
    _wallpaperImageBeginDrag(e, kind) {
      e.preventDefault();
      e.stopPropagation(); // don't let this bubble into the canvas's marquee-select handler
      const edit = this._wallWallpaperEdit;
      if (!edit) return;
      this._wallpaperDrag = {
        kind,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startX: edit.x, startY: edit.y,
        startWidth: edit.width, startHeight: edit.height,
      };
      window.addEventListener('pointermove', this._onWallpaperImagePointerMove, { signal: this._abort.signal });
      window.addEventListener('pointerup', this._onWallpaperImagePointerUp, { signal: this._abort.signal });
    }

    _onWallpaperImagePointerMove(e) {
      const drag = this._wallpaperDrag;
      const edit = this._wallWallpaperEdit;
      if (!drag || !edit) return;
      // Screen-pixel delta -> logical wall-canvas px (edit.x/y/width/height
      // are logical, same space as _wallPlacements) -- the same zoom
      // undo _wallSnapCandidate does for a tile drag.
      const dx = (e.clientX - drag.startClientX) / this._wallZoom;
      const dy = (e.clientY - drag.startClientY) / this._wallZoom;
      if (drag.kind === 'move') {
        edit.x = drag.startX + dx;
        edit.y = drag.startY + dy;
      } else {
        const width = Math.max(20, drag.startWidth + dx);
        edit.width = width;
        edit.height = width / edit.aspectRatio;
      }
      // Direct style mutation (not a full re-render) keeps the drag smooth
      // and avoids reloading the background <img> on every pointer move.
      const bg = this.shadowRoot.getElementById('wall-canvas').querySelector('.wall-wallpaper-bg');
      if (bg) {
        bg.style.left = `${edit.x}px`;
        bg.style.top = `${edit.y}px`;
        bg.style.width = `${edit.width}px`;
        bg.style.height = `${edit.height}px`;
      }
    }

    _onWallpaperImagePointerUp() {
      if (!this._wallpaperDrag) return;
      window.removeEventListener('pointermove', this._onWallpaperImagePointerMove);
      window.removeEventListener('pointerup', this._onWallpaperImagePointerUp);
      this._wallpaperDrag = null;
      // No auto-save here: like the per-frame picker's staged mappings,
      // the wallpaper edit is local until an explicit Save Scene/Send.
    }

    // Save (as a scene) and/or send the current wallpaper edit -- called by
    // the Walls tab's normal Save Scene / Send to Frames buttons, which
    // dispatch here instead of their usual per-frame-mapping logic while
    // _wallWallpaperMode is active. pushNow=false ("Save as Scene") builds/
    // updates a scene without touching hardware; pushNow=true ("Send to
    // Frames") pushes immediately. Editing a previously-loaded wallpaper
    // scene (sceneId set) updates it in place rather than creating a
    // duplicate.
    async _saveWallWallpaper(pushNow) {
      const fb = this.shadowRoot.getElementById('wall-scene-fb');
      const edit = this._wallWallpaperEdit;
      const wall = this._activeWall();

      if (!wall || !edit || !edit.imageId) {
        if (fb) {
          fb.className = 'feedback err';
          fb.textContent = 'Choose a wallpaper image first.';
          fb.style.display = 'block';
        }
        return;
      }

      let sceneName = edit.sceneName;
      if (!pushNow && !sceneName) {
        sceneName = (window.prompt('Name this wallpaper scene:') || '').trim();
        if (!sceneName) return;
      }

      const btn = this.shadowRoot.getElementById(pushNow ? 'wall-send-btn' : 'wall-save-scene-btn');
      const origText = btn ? btn.textContent : '';
      if (btn) {
        btn.disabled = true;
        btn.textContent = pushNow ? '⏳ Sending…' : '🎬 Saving…';
      }
      if (fb) fb.style.display = 'none';

      try {
        // The backend computes crop boxes from the wall record it has on
        // file, not from anything in this request -- flush any in-flight
        // debounced drag save first so it sees the latest frame positions.
        await this._flushWallLayoutSave();

        const resp = await fetch(`/api/digital_frames/walls/${wall.wall_id}/wallpaper`, {
          method: 'POST',
          headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({
            image_id: edit.imageId,
            image_rect: { x: edit.x, y: edit.y, width: edit.width, height: edit.height },
            push_now: pushNow,
            save_scene: !pushNow,
            scene_name: sceneName || undefined,
            scene_id: (!pushNow && edit.sceneId) || undefined,
          }),
        });

        const result = await resp.json().catch(() => ({}));
        if (!resp.ok || !result.success) {
          throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
        }
        if (!pushNow && result.scene_save_error) {
          throw new Error(result.scene_save_error);
        }

        if (!pushNow && result.scene_id) {
          // Now editable in place on the next save, and reselectable from
          // the scene picker without re-picking it.
          edit.sceneId = result.scene_id;
          edit.sceneName = sceneName;
          await this._loadScenes();
          this._renderWallScenePicker();
          const sceneSelect = this.shadowRoot.getElementById('wall-scene-select');
          if (sceneSelect) sceneSelect.value = result.scene_id;
        }

        if (fb) {
          const failedCount = result.frames_failed || 0;
          if (pushNow && failedCount > 0) {
            const failedFrames = (result.results || [])
              .filter(r => !r.sent)
              .map(r => {
                const frame = this._frames.find(f => f.entryId === r.entry_id);
                return `${frame ? frame.title : r.entry_id}${r.message ? `: ${r.message}` : ''}`;
              })
              .join('; ');
            fb.className = 'feedback err';
            fb.textContent = `⚠ Sent to ${result.frames_updated - failedCount} of ${result.frames_updated} frames -- failed: ${failedFrames}`;
          } else {
            fb.className = 'feedback ok';
            fb.textContent = pushNow
              ? '🚀 Wallpaper sent to all wall frames successfully!'
              : `🎬 Saved Home Assistant Scene "${sceneName}" successfully!`;
          }
          fb.style.display = 'block';
        }
      } catch (err) {
        console.error('[fraimic-panel] Wallpaper save/send failed:', err);
        if (fb) {
          fb.className = 'feedback err';
          fb.textContent = `Action failed: ${err.message}`;
          fb.style.display = 'block';
        }
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = origText;
        }
      }
    }

    // Sends whatever's currently previewed for every known frame (pending
    // edits take priority over the loaded scene's own mapping, per
    // _wallEffectiveMapping) straight to the physical frames -- same
    // per-image endpoint the Library tab's "Send to frame" button uses, so
    // this works whether or not the preview has been saved back to a scene
    // yet. Not scoped to placed tiles -- a frame not on this wall's canvas
    // still gets sent if it has an image assigned, since placement and
    // "active" are unrelated (see the note above this section).
    // Record a queued (on-deck) send on the in-memory frame so wall tiles
    // and Frame Info show the waiting image without waiting for a frames
    // list refresh. imageId may be null for raw uploads.
    _markFrameOnDeck(frame, imageId) {
      if (!frame) return;
      frame.queued = true;
      frame.queuedImageId = imageId || null;
      frame.queuedAt = Date.now() / 1000;
      if (imageId) {
        frame.lastImageId = imageId;
        frame.hasThumbnail = true;
      } else {
        frame.hasThumbnail = true;
      }
    }

    _clearFrameOnDeck(frame) {
      if (!frame) return;
      frame.queued = false;
      frame.queuedImageId = null;
      frame.queuedAt = null;
    }

    // One library image → one physical frame, immediately. Shared by the
    // per-tile picker's Send button and "Send to Frames" (whole wall).
    // Returns { queued } on acceptance; throws on a real failure.
    async _sendLibraryImageToFrame(frame, imageId) {
      const form = new FormData();
      // entry_id is the reliable key (survives entity-registry / reload races);
      // entity_id remains for older backends and status sensors.
      if (frame.entryId) form.append('entry_id', frame.entryId);
      if (frame.entityId) form.append('entity_id', frame.entityId);
      form.append('image_id', imageId);
      if (this._packerOverride) form.append('packer', this._packerOverride);
      const resp = await fetch('/api/digital_frames/library/send', {
        method: 'POST', headers: this._authHeaders(), body: form,
      });
      const result = await resp.json().catch(() => ({}));
      if (result.queued) {
        this._markFrameOnDeck(frame, imageId);
        return { queued: true };
      }
      if (!resp.ok || !result.success) {
        throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
      }
      this._clearFrameOnDeck(frame);
      return { queued: false };
    }

    async _sendWallToFrames() {
      if (this._wallWallpaperMode) return this._saveWallWallpaper(true);

      const fb  = this.shadowRoot.getElementById('wall-scene-fb');
      const btn = this.shadowRoot.getElementById('wall-send-btn');

      // Separate handling for image and skill mappings.
      const imageTargets = this._frames
        .map(frame => {
          const mapping = this._wallEffectiveMapping(frame.entryId);
          if (mapping && typeof mapping === 'string') {
            return { entryId: frame.entryId, frame, imageId: mapping };
          }
          return null;
        })
        .filter(t => t && t.frame && t.frame.entityId && t.imageId && typeof t.imageId === 'string');

      const skillTargets = this._frames
        .map(frame => {
          const mapping = this._wallEffectiveMapping(frame.entryId);
          if (mapping && typeof mapping === 'object' && mapping.type === 'skill') {
            return { entryId: frame.entryId, frame, skillId: mapping.skill_id };
          }
          return null;
        })
        .filter(t => t && t.frame && t.frame.entityId && t.skillId);

      // A wallpaper's per-frame slice (see KPF 36) -- an object, not a
      // string, so it never matched imageTargets above. Sent as one batch
      // via DigitalFramesWallSendView, since only the backend can compose
      // the correctly cropped wire bytes; the per-frame image-send endpoint
      // (_sendLibraryImageToFrame uses) has no crop-override param. Before
      // this branch existed, a wallpaper-mapped frame here was silently
      // skipped entirely -- "Send to Frames" reported success while never
      // touching that frame or updating its thumbnail.
      const cropTargets = this._frames
        .map(frame => {
          const mapping = this._wallEffectiveMapping(frame.entryId);
          if (mapping && typeof mapping === 'object' && mapping.type === 'image_crop') {
            return { entryId: frame.entryId, frame, mapping };
          }
          return null;
        })
        .filter(t => t && t.frame);

      if (!imageTargets.length && !skillTargets.length && !cropTargets.length) {
        fb.className = 'feedback err';
        fb.textContent = 'No frames have an image or skill assigned yet.';
        fb.style.display = 'block';
        return;
      }

      const prevText = btn.textContent;
      btn.disabled = true;
      btn.textContent = '⏳ Sending…';

      const imageResults = await Promise.all(imageTargets.map(async (t) => {
        try {
          const r = await this._sendLibraryImageToFrame(t.frame, t.imageId);
          if (r.queued) return { ...t, success: false, queued: true };
          return { ...t, success: true };
        } catch (err) {
          return { ...t, success: false, message: err.message };
        }
      }));

      const skillResults = await Promise.all(skillTargets.map(async (t) => {
        try {
          const r = await this._sendSkillToFrame(t.frame, t.skillId);
          if (r.queued) return { ...t, success: false, queued: true };
          return { ...t, success: true };
        } catch (err) {
          return { ...t, success: false, message: err.message };
        }
      }));

      const cropResults = cropTargets.length
        ? await this._sendCropMappingsToFrames(cropTargets)
        : [];

      const results = [...imageResults, ...skillResults, ...cropResults];

      const ok     = results.filter(r => r.success);
      // Queued frames haven't actually received the image yet -- don't
      // optimistically update lastImageId for those, only for immediate
      // successes.
      const queued = results.filter(r => r.queued);
      const failed = results.filter(r => !r.success && !r.queued);

      if (ok.length) {
        for (const r of ok) {
          this._clearFrameOnDeck(r.frame);
          // Update lastImageId for image targets; for skills we keep as is.
          if (r.imageId) {
            r.frame.lastImageId = r.imageId;
          }
        }
      }
      // Queued frames already marked on-deck inside _sendLibraryImageToFrame or _sendSkillToFrame.
      if (ok.length || queued.length) {
        this._renderFrames();
      }

      const parts = [];
      if (ok.length) parts.push(`✓ Sent to ${ok.length} frame${ok.length === 1 ? '' : 's'}`);
      if (queued.length) {
        parts.push(`⏳ ${queued.length} on deck (asleep): `
          + queued.map(q => q.frame.title).join(', '));
      }
      if (failed.length) {
        parts.push(`✗ failed: ` + failed.map(f => `${f.frame.title}: ${f.message}`).join(', '));
      }
      fb.className = failed.length ? 'feedback err' : 'feedback ok';
      fb.textContent = parts.join('  ');
      fb.style.display = 'block';

      btn.disabled = false;
      btn.textContent = prevText;
    }

    async _sendSkillToFrame(frame, skillId) {
      const form = new FormData();
      if (frame.entryId) form.append('entry_id', frame.entryId);
      if (frame.entityId) form.append('entity_id', frame.entityId);
      const resp = await fetch(`/api/digital_frames/skills/${encodeURIComponent(skillId)}/send`, {
        method: 'POST', headers: this._authHeaders(), body: form,
      });
      const result = await resp.json().catch(() => ({}));
      if (result.queued) {
        this._markFrameOnDeck(frame, null);
        return { queued: true };
      }
      if (!resp.ok || !result.success) {
        throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
      }
      this._clearFrameOnDeck(frame);
      return { queued: false };
    }

    // Sends every image_crop-mapped frame's slice in one batch via
    // DigitalFramesWallSendView -- see _sendWallToFrames's cropTargets
    // comment for why this can't go through _sendLibraryImageToFrame like
    // a plain image mapping. Deliberately does NOT set frame.lastImageId
    // on success (unlike the plain-image path): that field is the shared
    // background's image_id, and using it as the tile's thumbnail source
    // would reproduce the exact "every wallpaper frame shows the same
    // uncropped image" bug omitting image_id on the backend send already
    // fixes -- the tile's own per-frame preview comes from
    // coordinator.last_thumbnail (via /frame/{id}/thumbnail) on the next
    // frames-list refresh instead.
    async _sendCropMappingsToFrames(cropTargets) {
      const wall = this._activeWall();
      if (!wall) {
        return cropTargets.map(t => ({ ...t, success: false, message: 'No active wall' }));
      }
      const mappings = {};
      for (const t of cropTargets) mappings[t.entryId] = t.mapping;

      let result;
      try {
        const resp = await fetch(`/api/digital_frames/walls/${wall.wall_id}/send`, {
          method: 'POST',
          headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ mappings }),
        });
        result = await resp.json().catch(() => ({}));
        if (!resp.ok || !result.success) {
          const message = result.message || resp.statusText || `HTTP ${resp.status}`;
          return cropTargets.map(t => ({ ...t, success: false, message }));
        }
      } catch (err) {
        return cropTargets.map(t => ({ ...t, success: false, message: err.message }));
      }

      const byEntry = {};
      for (const r of result.results || []) byEntry[r.entry_id] = r;
      return cropTargets.map(t => {
        const r = byEntry[t.entryId];
        if (!r) return { ...t, success: false, message: 'No result returned for this frame' };
        if (r.queued) return { ...t, success: false, queued: true };
        if (!r.success) return { ...t, success: false, message: r.message || 'Send failed' };
        return { ...t, success: true };
      });
    }

    // Keeps the Save Scene button (and the explanatory hint above it) in
    // sync with the album lock -- called after every wall canvas render.
    _updateWallSaveToSceneAvailability() {
      const btn  = this.shadowRoot.getElementById('wall-save-scene-btn');
      const hint = this.shadowRoot.getElementById('wall-lock-hint');
      const lockedAlbum = this._wallSceneAlbumLock();

      if (!lockedAlbum) {
        btn.disabled = false;
        btn.title = '';
        hint.style.display = 'none';
        return;
      }

      const violated = this._wallHasOffAlbumPick();
      btn.disabled = violated;
      hint.style.display = 'block';
      if (violated) {
        hint.className = 'wall-lock-hint warn';
        hint.textContent = `Save Scene is off -- this add-on scene is locked to the "${lockedAlbum}" album ` +
          `and at least one pick here comes from elsewhere. Switch the scene picker to "Create New…" to keep ` +
          `it as a new scene, or re-pick from "${lockedAlbum}" to re-enable saving back to the original.`;
        btn.title = `Locked to the "${lockedAlbum}" album`;
      } else {
        hint.className = 'wall-lock-hint';
        hint.textContent = `This is an add-on scene -- locked to the "${lockedAlbum}" album.`;
        btn.title = '';
      }
    }

    // Which image_id (if any) is currently showing on a wall tile: a pending
    // edit made this session takes priority over the active preview scene's
    // own mapping ('' means the user explicitly cleared this tile).
    _wallEffectiveMapping(entryId) {
      if (Object.prototype.hasOwnProperty.call(this._wallPendingMappings, entryId)) {
        return this._wallPendingMappings[entryId] || null;
      }
      const scene = this._wallActiveSceneId
        && this._scenes.find(s => s.scene_id === this._wallActiveSceneId);
      return (scene && scene.mappings && scene.mappings[entryId]) || null;
    }

    // A mapping value is a plain library image_id (string), a skill
    // assignment (handled separately by callers), or an image_crop object
    // (a wallpaper background + this frame's slice of it, see KPF 36) --
    // this pulls out the library image_id to preview from either shape.
    // When the image_crop belongs to the *active scene's own* wallpaper,
    // _renderWallTileContent renders it as a windowed slice instead of
    // calling _loadThumbnail with this id (which would show the full,
    // uncropped background) -- this is only reached for image_crop
    // mappings with no matching wallpaper context (e.g. in the palette, or
    // previewing a mapping from a scene not currently loaded's wallpaper),
    // where showing the full background is correct-ish and non-broken,
    // unlike passing the raw mapping object straight into _loadThumbnail
    // (which stringifies it to the literal "[object Object]" as both a
    // cache key and a fetch URL).
    _wallMappingImageId(mapping) {
      if (!mapping) return null;
      if (typeof mapping === 'string') return mapping;
      if (typeof mapping === 'object' && mapping.type === 'image_crop') return mapping.image_id;
      return null;
    }

    // The active preview scene's wallpaper rect ({image_id, x, y, width,
    // height} in wall-canvas px), or null for an ordinary scene / no scene
    // selected. Drives the read-only windowed tile preview in normal
    // (non-wallpaper-editing) mode -- see _renderWallCanvas.
    _wallActiveWallpaper() {
      const scene = this._wallActiveSceneId
        && this._scenes.find(s => s.scene_id === this._wallActiveSceneId);
      return (scene && scene.wallpaper) || null;
    }

    _renderWallTileContent(tile, entryId, frame) {
      // Media lives in its own child so re-rendering an image never wipes
      // the tile's footer (name/status/gear) or remove button.
      let media = tile.querySelector('.wall-tile-media');
      if (!media) {
        media = document.createElement('div');
        media.className = 'wall-tile-media';
        tile.prepend(media);
      }
      // State badge: at a glance, is this tile part of the send model
      // (staged this session / mapped by the selected scene) or just
      // showing what's physically on the frame right now?
      let badge = tile.querySelector('.wall-tile-badge');
      if (!badge) {
        badge = document.createElement('div');
        badge.className = 'wall-tile-badge';
        tile.appendChild(badge);
      }

      const mapping = this._wallEffectiveMapping(entryId);
      const stagedThisSession =
        Object.prototype.hasOwnProperty.call(this._wallPendingMappings, entryId)
        && this._wallPendingMappings[entryId];

      if (mapping && typeof mapping === 'object' && mapping.type === 'skill') {
        const skill = (this._skills || []).find(s => s.skill_id === mapping.skill_id);
        media.className = 'wall-tile-media wall-tile-skill';
        media.innerHTML = `
          <div class="wall-tile-skill-icon">${this._skillIcon(skill ? skill.content_mode : null)}</div>
          <div class="wall-tile-skill-label">${this._esc(skill ? skill.name : 'Skill')}</div>
        `;
        badge.textContent = stagedThisSession ? 'staged' : 'skill';
        badge.dataset.kind = stagedThisSession ? 'staged' : 'skill';
        badge.style.display = '';
        return;
      }
      media.className = 'wall-tile-media';
      tile.classList.remove('wall-wallpaper-tile');

      const imageId = this._wallMappingImageId(mapping);
      if (imageId) {
        const wallpaper = this._wallActiveWallpaper();
        if (mapping && typeof mapping === 'object' && mapping.type === 'image_crop'
            && wallpaper && wallpaper.image_id === mapping.image_id) {
          // This frame's content is a window into the shared wallpaper
          // background rendered once behind every tile (see
          // _renderWallCanvas) -- showing the full uncropped background
          // here instead (the only thing _loadThumbnail could do) would
          // make every wallpaper frame look identical rather than each
          // showing its own slice.
          media.innerHTML = '';
          tile.classList.add('wall-wallpaper-tile');
          badge.textContent = stagedThisSession ? 'staged' : 'scene';
          badge.dataset.kind = stagedThisSession ? 'staged' : 'scene';
          badge.style.display = '';
          return;
        }
        media.innerHTML = '';
        // _loadThumbnail paints synchronously on a cache hit and dedupes
        // concurrent fetches, so repeated renders and same-image tiles are
        // cheap.
        this._loadThumbnail(imageId, media);
        badge.textContent = stagedThisSession ? 'staged' : 'scene';
        badge.dataset.kind = stagedThisSession ? 'staged' : 'scene';
        badge.style.display = '';
        return;
      }

      // No assignment for this tile. Two modes (per Dale):
      // - VIEWING (no scene selected, nothing staged/cleared): show what's
      //   actually on the physical frame, labeled "on frame" — or, when a
      //   send is queued for a sleeping frame, show the waiting image as
      //   "on deck" so you can see what will deliver on wake.
      // - MODELING (a scene is selected, or any pick/clear was made this
      //   session): a tile without an assignment must read BLANK -- blank
      //   means "Send to Frames will not touch this frame", and showing
      //   the frame's current content here would make the send model
      //   ambiguous again.
      const modeling = !!this._wallActiveSceneId
        || Object.keys(this._wallPendingMappings).length > 0;
      const deckImageId = frame.queuedImageId || (frame.queued ? frame.lastImageId : null);
      if (!modeling && frame.queued && deckImageId) {
        media.innerHTML = '';
        this._loadThumbnail(deckImageId, media);
        badge.textContent = 'on deck';
        badge.dataset.kind = 'ondeck';
        badge.style.display = '';
      } else if (!modeling && frame.queued && frame.hasThumbnail) {
        media.innerHTML = '';
        this._loadFrameThumbnail(frame.entryId, media);
        badge.textContent = 'on deck';
        badge.dataset.kind = 'ondeck';
        badge.style.display = '';
      } else if (!modeling && frame.lastImageId) {
        media.innerHTML = '';
        this._loadThumbnail(frame.lastImageId, media);
        badge.textContent = 'on frame';
        badge.dataset.kind = 'onframe';
        badge.style.display = '';
      } else if (!modeling && frame.hasThumbnail) {
        media.innerHTML = '';
        this._loadFrameThumbnail(frame.entryId, media);
        badge.textContent = 'on frame';
        badge.dataset.kind = 'onframe';
        badge.style.display = '';
      } else {
        media.innerHTML = `<div>${this._esc(frame.title)}</div>`;
        badge.style.display = 'none';
      }
    }

    // NOT a CSS attribute-selector lookup: this file's top-level `CSS` const
    // (the stylesheet template string, see top of file) shadows the global
    // `CSS` object everywhere in this closure, so `CSS.escape` is unavailable
    // here -- it would throw "CSS.escape is not a function".
    _wallTileEl(canvas, entryId) {
      return [...canvas.querySelectorAll('.wall-tile')].find(el => el.dataset.entryId === entryId) || null;
    }

    // Applies immediately when idle, then coalesces bursts to one style
    // write per frame -- high-rate pointer devices can deliver pointermove
    // faster than the display can paint.
    _positionWallGhost(clientX, clientY) {
      const drag = this._wallDrag;
      if (!drag) return;
      drag.lastX = clientX;
      drag.lastY = clientY;
      if (drag.raf) return; // a frame is already scheduled; it reads lastX/lastY
      this._applyWallGhost(drag);
      drag.raf = requestAnimationFrame(() => {
        drag.raf = null;
        if (this._wallDrag === drag) this._applyWallGhost(drag);
      });
    }

    _applyWallGhost(drag) {
      const canvasRect = this.shadowRoot.getElementById('wall-canvas').getBoundingClientRect();
      const outside = drag.lastX < canvasRect.left || drag.lastX > canvasRect.right
        || drag.lastY < canvasRect.top || drag.lastY > canvasRect.bottom;

      if (drag.group) {
        // Group drag: every member's ghost keeps its exact screen offset
        // from where its tile started (no snap-to-cursor jump), so the
        // formation visibly moves as one.
        const dxRaw = drag.lastX - drag.startClientX;
        const dyRaw = drag.lastY - drag.startClientY;
        const bad = this._wallGroupDropCandidates(drag) === null;
        for (const member of drag.group) {
          member.ghost.style.left = `${member.screenLeft + dxRaw}px`;
          member.ghost.style.top  = `${member.screenTop + dyRaw}px`;
          member.ghost.classList.toggle('colliding', bad);
          // A group dragged off-canvas cancels (it never mass-removes) --
          // so no off-canvas removal hint for groups.
        }
        return;
      }

      drag.ghost.style.left = `${drag.lastX - drag.dims.width / 2}px`;
      drag.ghost.style.top  = `${drag.lastY - drag.dims.height / 2}px`;
      // Live hints, at most once per rAF: red when the drop would be
      // rejected for overlapping another tile; faded when a tile drag is
      // outside the canvas (release there = remove from this wall).
      const { x, y } = this._wallSnapCandidate(drag, drag.lastX, drag.lastY);
      drag.ghost.classList.toggle('colliding', this._wallCollidesAt(drag.entryId, x, y));
      drag.ghost.classList.toggle('off-canvas', drag.kind === 'tile' && outside);
    }

    // Where each member of a group drag would land if dropped at the
    // pointer's current position: the anchor tile snaps to the grid and
    // every other member follows by the same delta (all placements start
    // on the grid, so the whole group stays on it). Returns null when any
    // member would leave the canvas or overlap a non-selected tile --
    // shared by the live ghost hint and the actual drop.
    _wallGroupDropCandidates(drag) {
      const { x, y } = this._wallSnapCandidate(drag, drag.lastX, drag.lastY);
      const dx = x - drag.startLeft;
      const dy = y - drag.startTop;
      const selectedIds = new Set(drag.group.map(m => m.entryId));
      const candidates = drag.group.map(m => ({
        id: m.entryId,
        x: m.startLeft + dx,
        y: m.startTop + dy,
      }));
      for (const c of candidates) {
        if (c.x < 0 || c.y < 0) return null;
        if (this._wallCollidesAt(c.id, c.x, c.y, selectedIds)) return null;
      }
      return candidates;
    }

    // A second pointerdown before the first drag's pointerup (overlapping
    // pointer inputs -- multi-touch/stylus+mouse, common on the touchscreen
    // tablets this dashboard is often wall-mounted on) used to overwrite
    // this._wallDrag without cleaning up the first drag's ghost element(s)
    // or "dragging" tile class -- a permanent floating ghost stuck on
    // screen, and _onWallPointerUp later finalizing/cancelling the WRONG
    // (second) drag when the first pointer's pointerup eventually fires.
    // Cancel whatever's in flight before starting a new one.
    _wallCancelInProgressDrag() {
      const drag = this._wallDrag;
      if (!drag) return;
      if (drag.ghost) drag.ghost.remove();
      if (drag.group) for (const member of drag.group) member.ghost.remove();
      this._wallDrag = null;
      const canvas = this.shadowRoot.getElementById('wall-canvas');
      const tileEl = this._wallTileEl(canvas, drag.entryId);
      if (tileEl) tileEl.classList.remove('dragging');
      if (drag.group) {
        for (const member of drag.group) {
          const el = this._wallTileEl(canvas, member.entryId);
          if (el) el.classList.remove('dragging');
        }
      }
    }

    _wallBeginDrag(e, entryId, kind) {
      e.preventDefault();
      const canvas = this.shadowRoot.getElementById('wall-canvas');
      const frame  = this._frames.find(f => f.entryId === entryId);
      if (!frame) return;
      this._wallCancelInProgressDrag();
      const dims = this._wallTileDims(frame);

      const isQuadrant = e.composedPath && e.composedPath().some(el => el.classList && el.classList.contains('wall-tile-quadrant'));

      // Pressing a member of a multi-selection drags the whole group; one
      // ghost per member so the formation is visible while dragging.
      // (Modifier-clicks toggle selection on pointerup instead -- if this
      // press turns out to be a shift-click, the ghosts are discarded
      // untouched since the pointer never moved.)
      const isGroupDrag = kind === 'tile'
        && this._wallSelection.has(entryId)
        && [...this._wallSelection].filter(id => id in this._wallPlacements).length > 1;

      let group = null;
      let ghost = null;
      if (isGroupDrag) {
        group = [];
        for (const id of this._wallSelection) {
          if (!(id in this._wallPlacements)) continue;
          const memberFrame = this._frames.find(f => f.entryId === id);
          const tileEl = this._wallTileEl(canvas, id);
          if (!memberFrame || !tileEl) continue;
          const memberDims = this._wallTileDims(memberFrame);
          const rect = tileEl.getBoundingClientRect();
          const memberGhost = document.createElement('div');
          memberGhost.className = 'wall-drag-ghost';
          // Ghosts live in raw screen space (appended to shadowRoot, not
          // the zoomed .wall-zoom-layer) -- scale their on-screen size by
          // zoom so they visually match the tile they'll actually place.
          memberGhost.style.width  = `${memberDims.width * this._wallZoom}px`;
          memberGhost.style.height = `${memberDims.height * this._wallZoom}px`;
          memberGhost.textContent = memberFrame.title;
          this.shadowRoot.appendChild(memberGhost);
          if (!isQuadrant) tileEl.classList.add('dragging');
          group.push({
            entryId: id,
            ghost: memberGhost,
            startLeft: parseFloat(tileEl.style.left) || 0,
            startTop:  parseFloat(tileEl.style.top) || 0,
            screenLeft: rect.left,
            screenTop:  rect.top,
          });
        }
      } else {
        ghost = document.createElement('div');
        ghost.className = 'wall-drag-ghost';
        ghost.style.width  = `${dims.width * this._wallZoom}px`;
        ghost.style.height = `${dims.height * this._wallZoom}px`;
        ghost.textContent = frame.title;
        this.shadowRoot.appendChild(ghost);
      }

      let startLeft = 0, startTop = 0;
      if (kind === 'tile') {
        const tileEl = this._wallTileEl(canvas, entryId);
        if (tileEl) {
          startLeft = parseFloat(tileEl.style.left) || 0;
          startTop  = parseFloat(tileEl.style.top) || 0;
          if (!isQuadrant) tileEl.classList.add('dragging');
        }
      }

      this._wallDrag = {
        kind, entryId, dims, ghost, group,
        startClientX: e.clientX, startClientY: e.clientY,
        startLeft, startTop,
        moved: false,
      };

      this._positionWallGhost(e.clientX, e.clientY);
      // signal: if the panel is detached mid-drag, _dispose severs these.
      window.addEventListener('pointermove', this._onWallPointerMove, { signal: this._abort.signal });
      window.addEventListener('pointerup', this._onWallPointerUp, { signal: this._abort.signal });
    }

    _onWallPointerMove(e) {
      const drag = this._wallDrag;
      if (!drag) return;
      if (!drag.moved && (Math.abs(e.clientX - drag.startClientX) > 4 || Math.abs(e.clientY - drag.startClientY) > 4)) {
        drag.moved = true;
      }
      this._positionWallGhost(e.clientX, e.clientY);
    }

    _onWallPointerUp(e) {
      const drag = this._wallDrag;
      if (!drag) return;
      window.removeEventListener('pointermove', this._onWallPointerMove);
      window.removeEventListener('pointerup', this._onWallPointerUp);
      // Same ghost/class teardown _wallBeginDrag needs before starting a
      // replacement drag -- reuse it here instead of duplicating it, so a
      // future change to what a drag/group entry needs torn down can't be
      // applied to one copy and missed on the other.
      this._wallCancelInProgressDrag();

      const canvas = this.shadowRoot.getElementById('wall-canvas');
      const tileEl = this._wallTileEl(canvas, drag.entryId);

      if (!drag.moved) {
        // A modifier-click (shift/ctrl/cmd) on a placed tile toggles it in
        // and out of the multi-selection -- and deliberately does NOT open
        // the image picker, which would bury the selection being built.
        if (drag.kind === 'tile' && (e.shiftKey || e.ctrlKey || e.metaKey)) {
          this._wallToggleSelection(drag.entryId);
          return;
        }
        // A click, not a drag -- select the tile (for arrow-key nudging)
        // and open the image picker for this frame instead of
        // "repositioning"/"placing" it. Applies to a palette item exactly
        // the same as a placed tile: a frame works the same on or off the
        // wall, so clicking either one always means "choose its image,"
        // never "place it here."
        if (drag.kind === 'tile') {
          if (!this._isAdmin()) return;
          const path = e.composedPath();
          const quadrant = path.find(el => el.classList && el.classList.contains('wall-tile-quadrant'));
          if (quadrant) {
            const action = quadrant.dataset.action;
            const frame = this._frames.find(f => f.entryId === drag.entryId);
            if (action === 'select-image') {
              this._wallSelectTile(drag.entryId);
              this._openWallImagePicker(drag.entryId);
            } else if (action === 'remove-tile') {
              this._removeTileFromWall(drag.entryId);
            } else if (action === 'info') {
              this._openFrameSettingsMenu(frame);
            } else if (action === 'configure') {
              this._openFrameConfigureFlow(frame);
            }
            return;
          }
          // Default fallback
          this._wallSelectTile(drag.entryId);
          this._openWallImagePicker(drag.entryId);
        } else {
          this._openWallImagePicker(drag.entryId);
        }
        return;
      }

      const canvasRect = canvas.getBoundingClientRect();
      const withinCanvas = e.clientX >= canvasRect.left && e.clientX <= canvasRect.right
        && e.clientY >= canvasRect.top && e.clientY <= canvasRect.bottom;

      if (drag.group) {
        // Group drop: all-or-nothing, and off-canvas is a cancel -- the
        // drag-off-to-remove gesture stays single-tile only, so a stray
        // group drag can never mass-remove frames.
        drag.lastX = e.clientX;
        drag.lastY = e.clientY;
        const candidates = withinCanvas ? this._wallGroupDropCandidates(drag) : null;
        if (!candidates) return; // tiles never moved; ghosts already gone
        for (const c of candidates) {
          this._wallPlacements[c.id] = { x: c.x, y: c.y };
          const el = this._wallTileEl(canvas, c.id);
          if (el) {
            el.style.left = `${c.x}px`;
            el.style.top  = `${c.y}px`;
          }
        }
        this._scheduleWallLayoutSave();
        return;
      }

      if (!withinCanvas) {
        if (drag.kind === 'palette') {
          // Dropped outside the wall -- treat as a cancel rather than
          // snapping it onto whichever edge happens to be nearest.
          this._renderWallCanvas();
        } else {
          // Dragging a placed tile off the wall removes it -- the drag
          // twin of the tile's ✕ button.
          this._removeTileFromWall(drag.entryId);
        }
        return;
      }

      const { x, y } = this._wallSnapCandidate(drag, e.clientX, e.clientY);

      if (this._wallCollidesAt(drag.entryId, x, y)) {
        // Tiles never overlap: a colliding tile-drag snaps back to where
        // it started; a colliding palette-drop cancels.
        if (drag.kind === 'tile' && tileEl) {
          tileEl.style.left = `${drag.startLeft}px`;
          tileEl.style.top  = `${drag.startTop}px`;
        } else {
          this._renderWallCanvas();
        }
        return;
      }

      this._wallPlacements[drag.entryId] = { x, y };
      // Re-placing a frame the user once removed from the default wall
      // lifts its tombstone, or the backend would keep it off at the next
      // reconcile.
      this._wallExcluded = this._wallExcluded.filter(id => id !== drag.entryId);
      if (drag.kind === 'tile' && tileEl) {
        // Repositioning changes nothing structural (same tiles, same
        // palette, same mappings, and -- in wallpaper mode -- the same
        // independent background rect) -- move the one tile in place
        // instead of tearing down and rebuilding the whole canvas.
        tileEl.style.left = `${x}px`;
        tileEl.style.top  = `${y}px`;
      } else {
        this._renderWallCanvas();
      }
      this._scheduleWallLayoutSave();
    }

    // Remove a frame's tile from the active wall -- via its ✕ or by
    // dragging it off the canvas. On the default wall the removal is
    // recorded as a tombstone (Wall.excluded) so the backend's auto-sync
    // doesn't put it straight back; the frame returns to the palette and
    // can be dragged back on at any time.
    _removeTileFromWall(entryId) {
      delete this._wallPlacements[entryId];
      const activeWall = this._activeWall();
      if (activeWall && activeWall.kind === 'default'
          && !this._wallExcluded.includes(entryId)) {
        this._wallExcluded.push(entryId);
      }
      this._wallSelection.delete(entryId);
      this._renderWallCanvas();
      this._updateWallAlignToolbar();
      this._scheduleWallLayoutSave();
    }

    // Layout persistence is automatic: every drop/nudge/remove schedules a
    // debounced save of a snapshot taken at schedule time, so a save in
    // flight always belongs to the wall (and state) it was scheduled for --
    // switching walls mid-debounce can't cross-write.
    _scheduleWallLayoutSave() {
      const wall = this._activeWall();
      if (!wall) return;
      if (this._wallSaveTimer) clearTimeout(this._wallSaveTimer);
      const wallId = wall.wall_id;
      const name = wall.name;
      const snapshot = JSON.parse(JSON.stringify(this._wallPlacements));
      const excluded = [...this._wallExcluded];
      this._wallSaveTimer = setTimeout(() => {
        this._wallSaveTimer = null;
        this._persistWallLayout(wallId, name, snapshot, excluded);
      }, 800);
      this._updateWallOfferBanner();
    }

    // Cancels any in-flight debounced drag save and persists immediately --
    // for callers (the wallpaper editor's Save/Send actions) that need the
    // backend's wall record to reflect the latest drag positions right now,
    // not up to 800ms from now.
    async _flushWallLayoutSave() {
      if (!this._wallSaveTimer) return;
      clearTimeout(this._wallSaveTimer);
      this._wallSaveTimer = null;
      const wall = this._activeWall();
      if (!wall) return;
      await this._persistWallLayout(
        wall.wall_id,
        wall.name,
        JSON.parse(JSON.stringify(this._wallPlacements)),
        [...this._wallExcluded]
      );
    }

    async _persistWallLayout(wallId, name, placements, excluded) {
      const fb = this.shadowRoot.getElementById('wall-fb');
      try {
        const resp = await fetch(`/api/digital_frames/walls/${wallId}`, {
          method: 'POST',
          headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, placements, excluded }),
        });
        const result = await resp.json().catch(() => ({}));
        if (!resp.ok || !result.success) {
          throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
        }
        // Sync the local record so a wall switch round-trip shows what was
        // just saved, without refetching the whole list.
        const wall = this._walls.find(w => w.wall_id === wallId);
        if (wall) {
          wall.placements = result.wall.placements;
          wall.excluded = result.wall.excluded || [];
        }
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Couldn't save layout: ${err.message}`;
        fb.style.display = 'block';
      }
    }

    _checkDefaultWallModified() {
      const active = this._activeWall();
      if (!active || active.kind !== 'default') return false;
      if (!this._defaultWallOriginalPlacements) return false;

      const saved = this._defaultWallOriginalPlacements;
      const current = this._wallPlacements || {};

      const savedKeys = Object.keys(saved);
      const currentKeys = Object.keys(current);

      if (savedKeys.length !== currentKeys.length) return true;

      for (const key of savedKeys) {
        if (!current[key]) return true;
        if (Math.abs(current[key].x - saved[key].x) > 0.1 || Math.abs(current[key].y - saved[key].y) > 0.1) {
          return true;
        }
      }
      return false;
    }

    _updateWallOfferBanner() {
      const banner = this.shadowRoot.getElementById('wall-offer-banner');
      if (!banner) return;
      if (this._checkDefaultWallModified()) {
        banner.style.display = 'flex';
      } else {
        banner.style.display = 'none';
      }
    }

    async _saveAsCustomWall() {
      const name = window.prompt('Name this custom wall (e.g. "My Custom Wall"):');
      if (!name || !name.trim()) return;

      const fb = this.shadowRoot.getElementById('wall-fb');
      try {
        const resp = await fetch('/api/digital_frames/walls', {
          method: 'POST',
          headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: name.trim(),
            placements: this._wallPlacements
          }),
        });
        const result = await resp.json().catch(() => ({}));
        if (!resp.ok || !result.success) {
          throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
        }
        fb.style.display = 'none';
        await this._loadWalls();
        this._openWall(result.wall.wall_id);
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Couldn't save custom wall: ${err.message}`;
        fb.style.display = 'block';
      }
    }

    _renderWallScenePicker() {
      const select = this.shadowRoot.getElementById('wall-scene-select');
      select.innerHTML = '<option value="">Create New…</option>' +
        this._scenes.map(s => `<option value="${this._esc(s.scene_id)}">${this._esc(s.name)}</option>`).join('');
      select.value = this._wallActiveSceneId || '';
      this.shadowRoot.getElementById('wall-delete-scene-btn').style.display = this._wallActiveSceneId ? '' : 'none';
    }

    _loadSceneOntoWall(sceneId) {
      this._wallActiveSceneId = sceneId || null;
      this._wallPendingMappings = {};
      this._wallPendingPickAlbum = {};
      // Toggles the Delete Scene button too -- see _renderWallScenePicker.
      this._renderWallScenePicker();
      if (this._wallWallpaperMode) {
        // Picking a different scene while already in the wallpaper editor
        // re-seeds it from that scene's stored transform, if it has one
        // (see Scene.wallpaper) -- otherwise there's nothing wallpaper-
        // shaped to load, so just clear back to "choose an image".
        const scene = this._wallActiveSceneId
          && this._scenes.find(s => s.scene_id === this._wallActiveSceneId);
        if (scene && scene.wallpaper) {
          this._loadWallWallpaperFromScene(scene);
        } else {
          this._wallWallpaperEdit = null;
          this._renderWallCanvas();
        }
        return;
      }
      this._renderWallCanvas();
    }

    // An add-on scene ships bound to the album its images were installed
    // into (see ScenePackManager -- every pack image is uploaded into, and
    // the pack's auto-built scene is scoped to, the same album). User-made
    // scenes have no such binding -- picking images from any album for any
    // frame is the whole point of building a scene by hand. Returns the
    // locked album name, or null when no lock applies.
    _wallSceneAlbumLock() {
      const scene = this._wallActiveSceneId && this._scenes.find(s => s.scene_id === this._wallActiveSceneId);
      return (scene && scene.source === 'addon' && scene.album) || null;
    }

    // True once any *currently pending* image pick was made while the
    // picker's album filter was set away from the scene's locked album --
    // this is what disables Save Scene for an existing add-on scene
    // (switching the picker to "Create New…" is never affected, since
    // forking into a new user-owned scene is always allowed). Clearing a
    // tile's image doesn't count -- only actually picking an off-album
    // image does.
    _wallHasOffAlbumPick() {
      const lockedAlbum = this._wallSceneAlbumLock();
      if (!lockedAlbum) return false;
      return Object.keys(this._wallPendingMappings).some(entryId =>
        this._wallPendingMappings[entryId] && this._wallPendingPickAlbum[entryId] !== lockedAlbum
      );
    }

    _wireWallImagePicker() {
      this.shadowRoot.getElementById('wall-image-picker-cancel').addEventListener('click', () => this._closeWallImagePicker());
      this.shadowRoot.getElementById('wall-image-picker-clear').addEventListener('click', () => {
        if (!this._wallImagePickerEntryId) return;
        this._wallPendingMappings[this._wallImagePickerEntryId] = '';
        this._closeWallImagePicker();
        this._renderWallCanvas();
      });
      this.shadowRoot.getElementById('wall-image-picker-album').addEventListener('change', () => this._loadWallImagePickerImages());
      this.shadowRoot.getElementById('wall-image-picker-portrait').addEventListener('click', () => this._setWallImagePickerOrientation('portrait'));
      this.shadowRoot.getElementById('wall-image-picker-landscape').addEventListener('click', () => this._setWallImagePickerOrientation('landscape'));
      // Clicking the transparent backdrop (not the panel itself) closes the
      // picker -- e.target is only the overlay element when the click lands
      // outside .wall-picker-box, same as a normal modal's "click outside
      // to dismiss", just without a darkened background.
      this.shadowRoot.getElementById('wall-image-picker-overlay').addEventListener('click', (e) => {
        if (e.target.id === 'wall-image-picker-overlay') this._closeWallImagePicker();
      });

      // "Upload a photo…" only STAGES the file (deliberately not a library
      // import; the Manage Library modal is for that) -- the Send button is
      // the one and only transmit action, same as library picks.
      const uploadBtn   = this.shadowRoot.getElementById('wall-picker-upload-btn');
      const uploadInput = this.shadowRoot.getElementById('wall-picker-upload-input');
      uploadBtn.addEventListener('click', () => uploadInput.click());
      uploadInput.addEventListener('change', () => {
        const file = uploadInput.files && uploadInput.files[0];
        uploadInput.value = '';   // same file can be re-picked next time
        if (!file) return;
        this._wallPickerSelectedFile = file;
        const grid = this.shadowRoot.getElementById('wall-image-picker-grid');
        grid.querySelectorAll('.image-picker-cell.selected').forEach(c => c.classList.remove('selected'));
        const fb = this.shadowRoot.getElementById('wall-image-picker-fb');
        fb.className = 'feedback ok';
        fb.textContent = `"${file.name}" ready — press Send below.`;
        fb.style.display = 'block';
        this._updateWallPickerSendButton();
      });

      this.shadowRoot.getElementById('wall-picker-send-btn')
        .addEventListener('click', () => this._sendFromWallPicker());
      this.shadowRoot.getElementById('wall-picker-schedule-btn')
        .addEventListener('click', () => this._scheduleFromWallPicker());
      this.shadowRoot.getElementById('wall-picker-crop-btn')
        .addEventListener('click', () => this._cropFromWallPicker());

      this._wireWallImagePickerDrag();
    }

    // Lets the picker panel be dragged by its header so the wall canvas
    // behind it stays reachable while choosing an image -- see the
    // .wall-picker-overlay/.wall-picker-box CSS comment for why this isn't a
    // centered modal-overlay like the rest of the panel's modals.
    _wireWallImagePickerDrag() {
      const header = this.shadowRoot.getElementById('wall-image-picker-header');
      const box    = this.shadowRoot.getElementById('wall-image-picker-box');

      header.addEventListener('pointerdown', (e) => {
        if (e.target.closest('button')) return; // don't hijack the close button
        e.preventDefault();

        const rect = box.getBoundingClientRect();
        // Switch from the CSS-centered default (left:50%+transform) to
        // absolute pixel positioning so the drag math below is a simple
        // delta -- and so the panel stays wherever it's dropped instead of
        // re-centering on the next open.
        box.style.left = `${rect.left}px`;
        box.style.top  = `${rect.top}px`;
        box.style.transform = 'none';
        header.classList.add('dragging');

        const startClientX = e.clientX, startClientY = e.clientY;
        const startLeft = rect.left, startTop = rect.top;

        // Coalesce style writes to one per frame (see _positionWallGhost).
        let lastX = e.clientX, lastY = e.clientY, raf = null;
        const apply = () => {
          box.style.left = `${startLeft + (lastX - startClientX)}px`;
          box.style.top  = `${startTop + (lastY - startClientY)}px`;
        };
        const onMove = (ev) => {
          lastX = ev.clientX;
          lastY = ev.clientY;
          if (raf) return;
          apply();
          raf = requestAnimationFrame(() => { raf = null; apply(); });
        };
        const onUp = () => {
          header.classList.remove('dragging');
          if (raf) { cancelAnimationFrame(raf); raf = null; }
          apply(); // land exactly on the final pointer position
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
        };
        // signal: if the panel is detached mid-drag, _dispose severs these.
        window.addEventListener('pointermove', onMove, { signal: this._abort.signal });
        window.addEventListener('pointerup', onUp, { signal: this._abort.signal });
      });
    }

    async _openWallImagePicker(entryId) {
      this._wallImagePickerEntryId = entryId;
      this._wallPickerSelectedFile = null;
      this._updateWallPickerSendButton();

      const overlay     = this.shadowRoot.getElementById('wall-image-picker-overlay');
      const albumSelect = this.shadowRoot.getElementById('wall-image-picker-album');
      const fb          = this.shadowRoot.getElementById('wall-image-picker-fb');
      fb.style.display = 'none';

      if (!this._albums || !this._albums.length) await this._loadAlbums();
      if (!this._skills) await this._loadXotdInstances();
      albumSelect.innerHTML = '<option value="">All Photos</option>' +
        '<option value="__skills__">✨ Live content</option>' +
        this._albums.map(a => `<option value="${this._esc(a.name)}">${this._esc(a.name)}</option>`).join('');
      // An add-on scene's images all ship in one dedicated album -- default
      // straight to it instead of "All Photos" so picking a replacement for
      // one of its frames doesn't require hunting it down manually. A
      // user-made scene has no such album, so this is a no-op for those.
      const lockedAlbum = this._wallSceneAlbumLock();
      albumSelect.value = lockedAlbum || '';

      this._updateWallImagePickerOrientationButtons();
      // Closed while the album load above was in flight? Showing the
      // overlay now would resurrect a picker the user already dismissed.
      if (this._wallImagePickerEntryId !== entryId) return;
      overlay.style.display = 'block';
      await this._loadWallImagePickerImages();
    }

    // Small portrait/landscape icon buttons in the picker header, right
    // where the user is already looking at this frame -- selecting a frame
    // to change its image is also the moment to change its orientation.
    // Same underlying select.select_option service call the Frames tab's
    // orientation dropdown uses; applies to the next image sent, not
    // whatever's already on the physical frame.
    _updateWallImagePickerOrientationButtons() {
      const entryId = this._wallImagePickerEntryId;
      const frame = entryId && this._frames.find(f => f.entryId === entryId);
      const portraitBtn  = this.shadowRoot.getElementById('wall-image-picker-portrait');
      const landscapeBtn = this.shadowRoot.getElementById('wall-image-picker-landscape');
      const has = !!(frame && frame.orientationEntityId);
      portraitBtn.style.display  = has ? '' : 'none';
      landscapeBtn.style.display = has ? '' : 'none';
      portraitBtn.classList.toggle('active', !!frame && frame.orientation === 'portrait');
      landscapeBtn.classList.toggle('active', !!frame && frame.orientation === 'landscape');
    }

    async _setWallImagePickerOrientation(orientation) {
      const entryId = this._wallImagePickerEntryId;
      const frame = entryId && this._frames.find(f => f.entryId === entryId);
      if (!frame || !frame.orientationEntityId) return;

      try {
        await this._hass.callService('select', 'select_option', {
          entity_id: frame.orientationEntityId,
          option: orientation === 'portrait' ? 'Portrait' : 'Landscape',
        });
        frame.orientation = orientation;
        this._updateWallImagePickerOrientationButtons();
        // The tile's on-canvas size is orientation-aware (see _wallTileDims).
        this._renderWallCanvas();
      } catch (err) {
        console.error('[fraimic-panel] failed to set orientation:', err);
        alert('Failed to change orientation.');
      }
    }

    // Separated from _openWallImagePicker so the album <select> can re-run
    // just this part without resetting the panel's dragged position or
    // reloading the album list.
    async _loadWallImagePickerImages() {
      const entryId = this._wallImagePickerEntryId;
      // A token, not just entryId, guards against a slow fetch from an
      // earlier open/album-change finishing after the user moved on --
      // without this, a stale response could render a grid whose click
      // handlers still assign to the wrong entryId or the wrong album filter.
      const token = (this._wallImagePickerToken = (this._wallImagePickerToken || 0) + 1);

      const grid        = this.shadowRoot.getElementById('wall-image-picker-grid');
      const albumSelect = this.shadowRoot.getElementById('wall-image-picker-album');
      const album       = albumSelect.value;
      grid.innerHTML = '<div class="modal-file-summary">Loading photos…</div>';

      const lockedAlbum = this._wallSceneAlbumLock();
      const hint = this.shadowRoot.getElementById('wall-image-picker-lock-hint');
      if (!lockedAlbum) {
        hint.style.display = 'none';
      } else if (album === lockedAlbum) {
        hint.className = 'wall-lock-hint';
        hint.textContent = `This is an add-on scene -- locked to the "${lockedAlbum}" album.`;
        hint.style.display = 'block';
      } else {
        hint.className = 'wall-lock-hint warn';
        hint.textContent = `Picking outside "${lockedAlbum}" will disable Save Scene for this session -- ` +
          `switch the scene picker to "Create New…" to keep this pick as a new scene instead.`;
        hint.style.display = 'block';
      }

      if (album === '__skills__') {
        this._renderWallPickerSkillsGrid(entryId, grid);
        this._updateWallPickerSendButton();
        return;
      }

      let images = [];
      try {
        const url = album
          ? `/api/digital_frames/library/list?album=${encodeURIComponent(album)}`
          : '/api/digital_frames/library/list';
        const resp = await fetch(url, { headers: this._authHeaders() });
        const result = await resp.json();
        images = result.images || [];
      } catch (err) {
        console.warn('[fraimic-panel] library load for wall image picker failed:', err);
      }

      if (token !== this._wallImagePickerToken) return; // superseded by a newer open/album change

      if (!images.length) {
        grid.innerHTML = album
          ? '<div class="modal-file-summary">No photos in this album yet.</div>'
          : '<div class="modal-file-summary">No photos in the library yet.</div>';
        return;
      }

      grid.innerHTML = '';
      for (const image of images) {
        const frame = this._frames.find(f => f.entryId === entryId);
        const frameOrient = frame ? frame.orientation : 'auto';
        const lock = image.orientation_lock || 'unlocked';
        let isMismatched = false;
        if (frameOrient === 'portrait' && lock === 'landscape') isMismatched = true;
        if (frameOrient === 'landscape' && lock === 'portrait') isMismatched = true;

        const cell = document.createElement('div');
        cell.className = 'image-picker-cell';
        if (isMismatched) {
          cell.classList.add('incompatible');
          cell.style.opacity = '0.3';
          cell.style.cursor = 'not-allowed';
        }
        cell.dataset.imageId = image.image_id;
        
        let titleText = image.filename;
        if (image.voice_name) titleText += ` (🗣 ${image.voice_name})`;
        if (isMismatched) titleText += ` (Incompatible with ${frameOrient} frame)`;
        cell.title = titleText;
        
        cell.innerHTML = `<div class="image-picker-thumb">🖼</div>`;

        this._loadThumbnail(image.image_id, cell.querySelector('.image-picker-thumb'));

        if (image.image_id === this._wallEffectiveMapping(entryId)) {
          cell.classList.add('selected');
        }
        if (isMismatched) {
          cell.addEventListener('click', (e) => {
            e.stopPropagation();
            alert(`This image is locked to ${lock} screens and cannot be placed on this ${frameOrient} frame.`);
          });
        } else {
          cell.addEventListener('click', () => {
            // Selecting only STAGES: the pending-mapping write that Save
            // Scene has always merged from, plus the live preview on the
            // tile. Nothing reaches the physical frame -- sending is always
            // its own deliberate click. Picking is the picker's job done,
            // so it closes itself; the tile preview is the confirmation.
            this._wallPickerSelectedFile = null;
            this._wallPendingMappings[entryId] = image.image_id;
            // Recorded at the moment of picking, from whichever album filter
            // was active right now -- not the image's own album tags -- so
            // this stays a simple, predictable "did you leave the scene's
            // locked album to make this pick" check (see _wallHasOffAlbumPick).
            this._wallPendingPickAlbum[entryId] = album;
            this._closeWallImagePicker();
            this._renderWallCanvas();
          });
        }
        grid.appendChild(cell);
      }
      this._updateWallPickerSendButton();
    }

    // The picker's "Skills" filter: same grid, same staging model as a
    // photo pick (see _loadWallImagePickerImages above) -- selecting a
    // skill sets a {type:'skill', skill_id} mapping instead of a bare
    // image_id, and the tile preview (_renderWallTileContent) renders it
    // as an icon+label rather than a thumbnail. Skill-type mappings are
    // NOT sendable via this picker's instant "▶ Send" button (see
    // _updateWallPickerSendButton) -- only via Save Scene + Send, or a
    // schedule -- so this grid never wires a send action, just staging.
    _renderWallPickerSkillsGrid(entryId, grid) {
      const skills = this._skills || [];
      if (!skills.length) {
        grid.innerHTML = '<div class="modal-file-summary">No live content yet — create some from the Live tab.</div>';
        return;
      }

      const current = this._wallEffectiveMapping(entryId);
      const currentSkillId = current && typeof current === 'object' && current.type === 'skill'
        ? current.skill_id
        : null;

      grid.innerHTML = '';
      for (const skill of skills) {
        const cell = document.createElement('div');
        cell.className = 'image-picker-cell';
        cell.dataset.skillId = skill.skill_id;
        cell.title = skill.name;
        cell.innerHTML = `
          <div class="image-picker-thumb" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px">
            <div style="font-size:26px">${this._skillIcon(skill.content_mode)}</div>
            <div style="font-size:10px;text-align:center;padding:0 4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%">${this._esc(skill.name)}</div>
          </div>
        `;
        if (skill.skill_id === currentSkillId) cell.classList.add('selected');
        cell.addEventListener('click', () => {
          this._wallPickerSelectedFile = null;
          this._wallPendingMappings[entryId] = { type: 'skill', skill_id: skill.skill_id };
          // Not a real album -- guarantees this reads as an "off-lock" pick
          // for an add-on scene locked to a specific photo album (see
          // _wallHasOffAlbumPick), which is the right call: a skill's
          // generated content was never part of that pack's own images.
          this._wallPendingPickAlbum[entryId] = '__skill__';
          this._closeWallImagePicker();
          this._renderWallCanvas();
        });
        grid.appendChild(cell);
      }
    }

    _updateWallPickerSendButton() {
      const btn = this.shadowRoot.getElementById('wall-picker-send-btn');
      const schedBtn = this.shadowRoot.getElementById('wall-picker-schedule-btn');
      const cropBtn = this.shadowRoot.getElementById('wall-picker-crop-btn');
      const entryId = this._wallImagePickerEntryId;
      const frame = entryId && this._frames.find(f => f.entryId === entryId);
      const mapping = frame ? this._wallEffectiveMapping(entryId) : null;
      const isSkillMapping = !!mapping && typeof mapping === 'object' && mapping.type === 'skill';
      const imageId = isSkillMapping ? null : mapping;

      // Crop needs a library original: the staged library pick, or the
      // library image already on the frame. A staged upload or skill has
      // nothing in the library to re-crop.
      const cropTargetId = this._wallPickerSelectedFile
        ? null
        : (imageId || (frame && frame.lastImageId) || null);
      cropBtn.disabled = !frame || !cropTargetId;
      cropBtn.title = cropTargetId
        ? 'Adjust how this photo is cropped for this frame'
        : 'Crop needs a library photo (staged here or already on the frame)';
      // A skill has no library image_id -- it can't be sent from this
      // instant button or scheduled through the image-picker path; use the
      // Daily Content tab's own "Send Now", Save Scene + Send, or the
      // Schedules tab instead. Scheduling otherwise stores a library
      // image_id, so it also needs a library pick -- a staged upload file
      // doesn't exist in the library until it's sent.
      schedBtn.disabled = !frame || !imageId || !!this._wallPickerSelectedFile;
      schedBtn.title = isSkillMapping
        ? 'Schedule a skill from the Schedules tab instead'
        : (this._wallPickerSelectedFile
          ? 'Scheduling needs a photo from the library — uploads can only be sent now'
          : 'Send this image at a future time');
      if (!frame) {
        btn.disabled = true;
        btn.textContent = '▶ Send';
        return;
      }
      if (this._wallPickerSelectedFile) {
        btn.disabled = false;
        btn.textContent = `▶ Send "${this._wallPickerSelectedFile.name}" to ${frame.title}`;
        return;
      }
      if (isSkillMapping) {
        btn.disabled = false;
        btn.title = 'Send live content to this frame now';
        btn.textContent = `▶ Send live content to ${frame.title}`;
        return;
      }
      btn.title = '';
      btn.disabled = !imageId;
      btn.textContent = `▶ Send to ${frame.title}`;
    }

    // The picker's one transmit action: sends whatever is staged (a library
    // selection, an uploaded file, or a live skill) to this frame, then closes.
    async _sendFromWallPicker() {
      const entryId = this._wallImagePickerEntryId;
      const frame = entryId && this._frames.find(f => f.entryId === entryId);
      if (!frame || !frame.entityId) return;
      const file = this._wallPickerSelectedFile;
      const mapping = this._wallEffectiveMapping(entryId);
      const isSkillMapping = !!mapping && typeof mapping === 'object' && mapping.type === 'skill';
      const skillId = isSkillMapping ? mapping.skill_id : null;
      const imageId = typeof mapping === 'string' ? mapping : null;
      if (!file && !imageId && !skillId) return;
      this._closeWallImagePicker();

      const fb = this.shadowRoot.getElementById('wall-scene-fb');
      fb.className = 'feedback ok';
      fb.textContent = `⏳ Sending to ${frame.title}…`;
      fb.style.display = 'block';
      try {
        let queued = false;
        if (file) {
          const form = new FormData();
          if (frame.entryId) form.append('entry_id', frame.entryId);
          if (frame.entityId) form.append('entity_id', frame.entityId);
          form.append('image', file);
          const resp = await fetch('/api/digital_frames/send_image', {
            method: 'POST', headers: this._authHeaders(), body: form,
          });
          const result = await resp.json().catch(() => ({}));
          if (result.queued) {
            queued = true;
            this._markFrameOnDeck(frame, null);
          } else if (!resp.ok || !result.success) {
            throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
          } else {
            this._clearFrameOnDeck(frame);
          }
        } else if (isSkillMapping && skillId) {
          const r = await this._sendSkillToFrame(frame, skillId);
          queued = r.queued;
        } else {
          const r = await this._sendLibraryImageToFrame(frame, imageId);
          queued = r.queued;
          if (!queued) frame.lastImageId = imageId;
        }
        if (queued || imageId || skillId) this._renderFrames();
        fb.textContent = queued
          ? `⏳ ${frame.title} is asleep — content is on deck; will send on wake.${this._wakeHint(frame)}`
          : `✓ Sent to ${frame.title}.`;
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Send to ${frame.title} failed: ${err.message}`;
      }
      setTimeout(() => { fb.style.display = 'none'; }, 4000);
    }

    _closeWallImagePicker() {
      this.shadowRoot.getElementById('wall-image-picker-overlay').style.display = 'none';
      this._wallImagePickerEntryId = null;
      this._wallPickerSelectedFile = null;
    }

    // "✂ Adjust Crop": hand the staged (or on-frame) library image to the
    // Library crop editor, pre-targeted at this frame -- same editor, same
    // saved-crop keys, so a crop adjusted from the wall behaves exactly
    // like one adjusted from the Library shelf. The editor's own "Send to
    // Canvas" then re-sends with the new framing.
    async _cropFromWallPicker() {
      const entryId = this._wallImagePickerEntryId;
      const frame = entryId && this._frames.find(f => f.entryId === entryId);
      if (!frame) return;
      const mapping = this._wallEffectiveMapping(entryId);
      const imageId = (typeof mapping === 'string' && mapping) || frame.lastImageId;
      if (!imageId) return;

      // The editor needs the full library record (saved crops, filename) --
      // the picker grid may have been album-filtered past it, so fall back
      // to a fresh list fetch.
      let image = (this._library || []).find(i => i.image_id === imageId);
      if (!image) {
        try {
          const resp = await fetch('/api/digital_frames/library/list', { headers: this._authHeaders() });
          const result = await resp.json();
          image = (result.images || []).find(i => i.image_id === imageId);
        } catch (_) { /* handled below */ }
      }
      const fb = this.shadowRoot.getElementById('wall-image-picker-fb');
      if (!image) {
        fb.className = 'feedback err';
        fb.textContent = 'This image is no longer in the library, so its crop can\'t be adjusted.';
        fb.style.display = 'block';
        return;
      }
      this._closeWallImagePicker();
      await this._openEditor(image, frame.entityId);
    }

    // "Create New…" (no active scene) prompts for a name and creates one;
    // an existing scene selected in the picker gets updated in place. Every
    // known frame's current effective mapping (see _wallEffectiveMapping)
    // is what gets saved -- not just frames placed on this wall's canvas,
    // since a frame works the same on or off it.
    async _saveWallScene() {
      if (this._wallWallpaperMode) return this._saveWallWallpaper(false);

      const fb = this.shadowRoot.getElementById('wall-scene-fb');

      if (!this._wallActiveSceneId) {
        const name = window.prompt('Name for the new scene:');
        if (!name || !name.trim()) return;

        const mappings = {};
        for (const frame of this._frames) {
          const imageId = this._wallEffectiveMapping(frame.entryId);
          if (imageId) mappings[frame.entryId] = imageId;
        }
        if (!Object.keys(mappings).length) {
          fb.className = 'feedback err';
          fb.textContent = 'Assign an image to at least one frame first.';
          fb.style.display = 'block';
          return;
        }

        try {
          const resp = await fetch('/api/digital_frames/scenes', {
            method: 'POST',
            headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: name.trim(), mappings }),
          });
          const result = await resp.json().catch(() => ({}));
          if (!resp.ok || !result.success) {
            throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
          }

          await this._loadScenes();
          this._wallActiveSceneId = result.scene.scene_id;
          this._wallPendingMappings = {};
          this._wallPendingPickAlbum = {};
          this._renderWallScenePicker();
          this._renderWallCanvas();

          fb.className = 'feedback ok';
          fb.textContent = `Created scene "${result.scene.name}".`;
          fb.style.display = 'block';
          setTimeout(() => { fb.style.display = 'none'; }, 3000);
        } catch (err) {
          fb.className = 'feedback err';
          fb.textContent = `Couldn't create scene: ${err.message}`;
          fb.style.display = 'block';
        }
        return;
      }

      // The button is already disabled for this -- this is a backstop, not
      // the primary guard, in case this ever gets invoked some other way.
      if (this._wallHasOffAlbumPick()) {
        fb.className = 'feedback err';
        fb.textContent = `This add-on scene is locked to the "${this._wallSceneAlbumLock()}" album -- ` +
          'switch the scene picker to "Create New…" to keep a pick from outside it.';
        fb.style.display = 'block';
        return;
      }

      try {
        await this._loadScenes();
        const scene = this._scenes.find(s => s.scene_id === this._wallActiveSceneId);
        if (!scene) {
          // Don't just dead-end here -- whatever the user picked is still
          // intact in this._wallPendingMappings, so point them at
          // "Create New…" instead of discarding it.
          console.error(
            '[fraimic-panel] wall scene save: active scene not found after reload',
            { activeSceneId: this._wallActiveSceneId, availableSceneIds: this._scenes.map(s => s.scene_id) }
          );
          this._wallActiveSceneId = null;
          this._renderWallScenePicker();
          throw new Error(
            "that scene isn't available anymore (renamed or deleted elsewhere). " +
            'Your image choices are still applied here -- switch to "Create New…" to save them as a new scene.'
          );
        }

        // Every currently known frame's effective mapping replaces its
        // entry in the scene (deleted if empty) -- mappings for an entry_id
        // that isn't a known frame at all (e.g. a since-removed frame) are
        // left untouched, since this session has no opinion on them.
        const mergedMappings = { ...scene.mappings };
        for (const frame of this._frames) {
          const imageId = this._wallEffectiveMapping(frame.entryId);
          if (imageId) {
            mergedMappings[frame.entryId] = imageId;
          } else {
            delete mergedMappings[frame.entryId];
          }
        }

        const resp = await fetch(`/api/digital_frames/scenes/${scene.scene_id}`, {
          method: 'POST',
          headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: scene.name, mappings: mergedMappings, album: scene.album }),
        });
        const result = await resp.json().catch(() => ({}));
        if (!resp.ok || !result.success) {
          throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
        }

        await this._loadScenes();
        this._wallPendingMappings = {};
        this._wallPendingPickAlbum = {};
        this._renderWallCanvas();

        fb.className = 'feedback ok';
        fb.textContent = `Saved scene "${scene.name}".`;
        fb.style.display = 'block';
        setTimeout(() => { fb.style.display = 'none'; }, 3000);
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Couldn't save scene: ${err.message}`;
        fb.style.display = 'block';
      }
    }

    async _deleteWallScene() {
      const scene = this._scenes.find(s => s.scene_id === this._wallActiveSceneId);
      if (!scene) return;
      if (!window.confirm(`Delete scene "${scene.name}"? This can't be undone.`)) return;

      const fb = this.shadowRoot.getElementById('wall-scene-fb');
      try {
        const resp = await fetch(`/api/digital_frames/scenes/${scene.scene_id}`, {
          method: 'DELETE', headers: this._authHeaders(),
        });
        const result = await resp.json().catch(() => ({}));
        if (!resp.ok || !result.success) {
          throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
        }
        await this._loadScenes();
        this._wallActiveSceneId = null;
        this._wallPendingMappings = {};
        this._wallPendingPickAlbum = {};
        this._renderWallScenePicker();
        this._renderWallCanvas();
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Couldn't delete scene: ${err.message}`;
        fb.style.display = 'block';
      }
    }

    // -----------------------------------------------------------------------
    // Scene packs -- curated public-domain image bundles, installable with
    // one click (downloads into the library, tags an album, builds a scene).
    // -----------------------------------------------------------------------

    async _loadScenePacks() {
      const fb = this.shadowRoot.getElementById('pack-fb');
      fb.style.display = 'none';
      try {
        const resp = await fetch('/api/digital_frames/scene_packs', { headers: this._authHeaders() });
        const result = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
        this._scenePacks = result.packs || [];
        this._galleryCatalog = result.catalog || {};
        this._scenePacksLoadedAt = Date.now();

        // Check for deep-linked preview in URL search params
        const params = new URLSearchParams(window.location.search);
        const packPreviewId = params.get('pack_preview');
        const packPreviewIdx = parseInt(params.get('pack_preview_idx') || '0', 10);
        if (packPreviewId && !this._packPreview) {
          const pack = this._scenePacks.find(p => p.id === packPreviewId);
          if (pack) {
            this._openPackPreview(pack, packPreviewIdx, true);
          }
        }

        return true;
      } catch (err) {
        console.error('[fraimic-panel] scene packs load failed:', err);
        // Only blank the grid if we've never had a good catalog -- once
        // _refreshScenePacksIfStale starts calling this opportunistically in
        // the background, a transient failure shouldn't nuke a catalog that
        // was already loaded and showing fine.
        if (!this._scenePacksLoadedAt) this._scenePacks = [];
        fb.className = 'feedback err';
        fb.textContent = `Couldn't load the scene pack catalog: ${err.message}`;
        fb.style.display = 'block';
        return false;
      }
    }

    // The Add-ons tab's catalog is otherwise only ever fetched once (at
    // _init) plus after this session's own install/sync/uninstall actions --
    // switching tabs or navigating away and back in the HA sidebar
    // (_revive) never refetched, so a manifest update (new/removed packs)
    // was invisible to an already-open browser tab until a full page
    // reload. Called on tab activation and on _revive; throttled so rapid
    // tab-clicking doesn't hammer the manifest endpoint.
    async _refreshScenePacksIfStale() {
      const STALE_AFTER_MS = 10000;
      if (this._scenePacksLoadedAt && Date.now() - this._scenePacksLoadedAt < STALE_AFTER_MS) return;
      await this._loadScenePacks();
      this._renderScenePacks();
    }

    // Packs are browsed through a category tile view first (this._packCategory
    // === null) and only fan out into a flat pack grid once a tile is clicked --
    // avoids dumping every pack (art + seasonal) into one undifferentiated grid.
    // xotd is filtered out of every catalog listing before this is ever
    // called (see _renderScenePacks) -- it's no longer a user-installable
    // pack, just the script source skills.py downloads for text-mode
    // rendering; skills themselves are managed from the "Daily Content" tab.
    _buildAnyPackCard(pack) {
      return this._buildPackCard(pack);
    }

    _galleryPackMatchesSearch(pack, q) {
      if (!q) return true;
      const hay = [
        pack.id, pack.name, pack.description, pack.license,
        ...(this._packCategoryTags(pack)),
        ...((pack.images || []).map((i) => i.title || '')),
      ].join(' ').toLowerCase();
      return hay.includes(q);
    }

    _renderScenePacks() {
      const root = this.shadowRoot;
      const rootView = root.getElementById('addons-root-view');
      const artView = root.getElementById('addons-art-view');
      const widgetsView = root.getElementById('addons-widgets-view');

      if (rootView) rootView.style.display = 'none';
      if (artView) artView.style.display = 'none';
      if (widgetsView) widgetsView.style.display = 'none';

      const view = this._packCategoryView || 'root';

      if (view === 'root') {
        if (rootView) rootView.style.display = 'block';
        this._renderExpansionPacksRoot();
      } else if (view === 'curated_art') {
        if (artView) artView.style.display = 'block';
        this._renderExpansionPacksArt();
      } else if (view === 'widgets') {
        if (widgetsView) widgetsView.style.display = 'block';
        this._renderExpansionPacksWidgets();
      }
    }

    _renderExpansionPacksRoot() {
      const root = this.shadowRoot;
      const featuredSec = root.getElementById('addons-featured-section');
      const featuredGrid = root.getElementById('gallery-featured-grid');
      
      const featured = (this._scenePacks || []).filter(p => p.type !== 'widget' && p.featured);
      
      if (featured.length) {
        if (featuredSec) featuredSec.style.display = 'block';
        if (featuredGrid) {
          featuredGrid.innerHTML = '';
          for (const pack of featured) {
            featuredGrid.appendChild(this._buildAnyPackCard(pack));
          }
        }
      } else {
        if (featuredSec) featuredSec.style.display = 'none';
      }

      this._renderFeaturedWidgetCards();
    }

    _renderExpansionPacksWidgets() {
      this._renderXotdModeTiles();
    }

    _renderExpansionPacksArt() {
      const grid = this.shadowRoot.getElementById('pack-grid');
      const crumb = this.shadowRoot.getElementById('addons-crumb');
      const q = this._gallerySearch || '';
      let visiblePacks = (this._scenePacks || []).filter((p) => p.type !== 'widget');
      visiblePacks = visiblePacks.filter((p) => this._galleryPackMatchesSearch(p, q));

      if (!this._scenePacks || !this._scenePacks.length) {
        if (crumb) crumb.style.display = 'none';
        if (grid) {
          grid.className = 'lib-grid';
          grid.innerHTML = `
            <div class="empty">
              <div class="empty-icon">⋯</div>
              <h2>Loading art collections…</h2>
            </div>
          `;
        }
        return;
      }

      if (!visiblePacks.length) {
        if (crumb) crumb.style.display = 'none';
        if (grid) {
          grid.className = 'lib-grid';
          grid.innerHTML = `
            <div class="empty">
              <div class="empty-icon">◈</div>
              <h2>No matches</h2>
              <p>Try another search term, or clear the search box.</p>
            </div>
          `;
        }
        return;
      }

      // Search: flat grid across the catalog
      if (q) {
        if (crumb) crumb.style.display = 'none';
        if (grid) {
          grid.className = 'lib-grid';
          grid.innerHTML = '';
          for (const pack of visiblePacks) {
            grid.appendChild(this._buildAnyPackCard(pack));
          }
        }
        return;
      }

      // Category browse
      if (!this._packCategory) {
        if (crumb) crumb.style.display = 'none';
        if (grid) {
          grid.className = 'category-grid';
          grid.innerHTML = '';
          for (const catId of this._artPackCategoryIds(visiblePacks)) {
            const packs = visiblePacks.filter((p) => this._packCategoryTags(p).includes(catId));
            if (packs.length > 0) {
              const tile = this._buildCategoryTile(catId, packs);
              tile.addEventListener('click', () => {
                this._packCategory = catId;
                this._pushState();
                this._renderScenePacks();
              });
              grid.appendChild(tile);
            }
          }
        }
        return;
      }

      const catInfo = this._packCategoryInfo(this._packCategory);
      if (crumb) {
        crumb.style.display = 'flex';
        crumb.innerHTML = `
          <button class="btn-ghost" id="addons-crumb-back">← Categories</button>
          <span class="addons-crumb-label">${this._esc(catInfo.label)}</span>
        `;
        crumb.querySelector('#addons-crumb-back').addEventListener('click', () => {
          this._packCategory = null;
          this._pushState();
          this._renderScenePacks();
        });
      }

      if (grid) {
        grid.className = 'lib-grid';
        grid.innerHTML = '';
        for (const pack of visiblePacks.filter((p) =>
          this._packCategoryTags(p).includes(this._packCategory)
        )) {
          grid.appendChild(this._buildAnyPackCard(pack));
        }
      }
    }

    _packCategoryTags(pack) {
      const raw = Array.isArray(pack.categories)
        ? pack.categories
        : (Array.isArray(pack.category) ? pack.category : [pack.category || 'famous_artists']);
      const tags = [];
      for (const tag of raw) {
        if (typeof tag !== 'string') continue;
        const normalized = tag.trim();
        if (normalized && !tags.includes(normalized)) tags.push(normalized);
      }
      return tags.length ? tags : ['famous_artists'];
    }


    _packCategoryInfo(catId) {
      if (PACK_CATEGORIES[catId]) return PACK_CATEGORIES[catId];
      return {
        label: String(catId || '')
          .replace(/[_-]+/g, ' ')
          .replace(/\b\w/g, c => c.toUpperCase()),
      };
    }

    _artPackCategoryIds(packs) {
      const ids = [];
      for (const pack of packs) {
        for (const tag of this._packCategoryTags(pack)) {
          if (tag === 'productivity' || ids.includes(tag)) continue;
          ids.push(tag);
        }
      }
      return ids.sort((a, b) => {
        const ai = PACK_CATEGORY_ORDER.indexOf(a);
        const bi = PACK_CATEGORY_ORDER.indexOf(b);
        if (ai !== -1 && bi !== -1) return ai - bi;
        if (ai !== -1) return -1;
        if (bi !== -1) return 1;
        return 0;
      });
    }

    _buildCategoryTile(catId, packs) {
      const info = this._packCategoryInfo(catId);
      const installedCount = packs.filter(p => p.installed).length;
      const coverUrl = `${SCENE_PACK_RAW_BASE}/${packs[0].cover}`;

      const el = document.createElement('div');
      el.className = 'card category-tile';
      el.innerHTML = `
        <img class="category-tile-cover" src="${this._esc(coverUrl)}" alt="${this._esc(info.label)}" loading="lazy" onerror="if (this.src.includes('ha-digital-frames-expansion-packs')) this.src = this.src.replace('ha-digital-frames-expansion-packs', 'frame-addons')">
        <div class="category-tile-overlay">
          <div class="category-tile-title">${this._esc(info.label)}</div>
          <div class="category-tile-summary">
            ${packs.length} pack${packs.length === 1 ? '' : 's'}${installedCount ? ` · ${installedCount} installed` : ''}
          </div>
        </div>
      `;
      el.addEventListener('click', () => {
        this._packCategory = catId;
        this._renderScenePacks();
      });
      return el;
    }

    _buildPackCard(pack) {
      const el = document.createElement('div');
      el.className = 'card pack-card';
      const sid = this._sid(pack.id);
      const count = (pack.images || []).length;
      const coverUrl = `${SCENE_PACK_RAW_BASE}/${pack.cover}`;
      const ver = pack.version ? ` · v${pack.version}` : '';
      const summaryText = `${count} image${count === 1 ? '' : 's'}${ver} · ${this._esc(pack.license || '')}`;

      let statusHtml;
      let badgeHtml = '';
      if (pack.installed) {
        statusHtml = `
          <button class="btn-ghost" id="pack-sync-${sid}" title="Re-check for missing or newly added images">🔄 Sync</button>
          <button class="btn-ghost" id="pack-remove-${sid}">🗑 Remove</button>
        `;
        badgeHtml = `
          <div style="margin-top:10px">
            <span class="badge-installed">✓ ${pack.scene_created ? 'In library · scene created' : 'In library'}</span>
          </div>
        `;
      } else {
        // Phase 2: default keeps auto-scene; library-only is explicit.
        statusHtml = `
          <button class="btn-primary" id="pack-install-${sid}" title="Add images to the library and create a scene">⬇ Install + scene</button>
          <button class="btn-ghost" id="pack-install-lib-${sid}" title="Add images to the library only">Library only</button>
        `;
      }

      el.innerHTML = `
        <img class="pack-cover" src="${this._esc(coverUrl)}" alt="${this._esc(pack.name)}" loading="lazy" title="Preview this collection" onerror="if (this.src.includes('ha-digital-frames-expansion-packs')) this.src = this.src.replace('ha-digital-frames-expansion-packs', 'frame-addons')">
        <div class="scene-card-title">${this._esc(pack.name)}${pack.featured ? ' ★' : ''}</div>
        <div class="pack-desc">${this._esc(pack.description || '')}</div>
        <div class="scene-card-summary">${summaryText}</div>
        <div class="btns" style="margin-top:10px">${statusHtml}</div>
        ${badgeHtml}
        <div class="feedback" id="pack-card-fb-${sid}"></div>
      `;

      el.querySelector('.pack-cover').addEventListener('click', () => this._openPackPreview(pack, 0));

      if (pack.installed) {
        el.querySelector(`#pack-sync-${sid}`)
          .addEventListener('click', () => this._syncPack(pack, el, sid));
        el.querySelector(`#pack-remove-${sid}`)
          .addEventListener('click', () => this._uninstallPack(pack, el, sid));
      } else {
        el.querySelector(`#pack-install-${sid}`)
          .addEventListener('click', () => {
            this._installPack(pack, el, sid, { createScene: true });
          });
        const libOnly = el.querySelector(`#pack-install-lib-${sid}`);
        if (libOnly) {
          libOnly.addEventListener('click', () => {
            this._installPack(pack, el, sid, { createScene: false });
          });
        }
      }

      return el;
    }

    // Renders one add-on config_schema field to HTML. This is the entire
    // contract between a pack manifest (frame-addons/scene_packs/index.json)
    // and the install modal -- add a field type here once, and every add-on
    // manifest can use it without another ha-digital-frames release.
    // Also reused by the xOTD instance modal (_openXotdModal) for both the
    // xotd catalog pack's own fields and its synthetic image-mode-only
    // fields, passing idPrefix='xotd' so its DOM ids (xotd-field-<name>,
    // xotd-row-<name>) never collide with the widget-install modal's
    // (widget-field-<name>/widget-row-<name>) -- both overlays exist in the
    // shadow DOM at once, just one hidden, so a shared id would silently
    // read/write the wrong modal's element.
    // Supported field shape:
    //   name       (required) -- maps to script_config[name] and DOM id <idPrefix>-field-<name>
    //   type       'string' (default) | 'select' | 'entity' | 'json' | 'boolean'
    //   label, placeholder, help (help supports **bold**)
    //   default    initial value for a fresh install
    //   required   enforced only while the field is visible (see show_if)
    //   options    [{value, label}] -- for type 'select' or 'checklist'
    //   domain     entity domain to offer, e.g. 'calendar' -- for type 'entity'
    //   multiple   for type 'entity': render a checkbox group (with a
    //              generic Select all / Clear toolbar once there's more
    //              than one entity) instead of a single <select>; value is
    //              a comma-joined list of entity ids (see
    //              _getFieldValue/_setFieldValue)
    //   type 'checklist'  multi-select checkbox group from field.options
    //              (same comma-joined string value as entity+multiple)
    //   show_if    {field, equals} -- row hidden unless that other field has this value
    //   group      'weather' places the field in the optional Location/Weather section
    //
    //   type 'json' is a free-form textarea for structured config (e.g. a
    //   custom quotes/scriptures list) that a plain string can't express --
    //   validated as JSON on submit and parsed into real config.json
    //   structure server-side for Live/agenda forms.
    _renderConfigField(field, idPrefix = 'xotd') {
      const fieldId = `${idPrefix}-field-${field.name}`;
      const label = this._esc(field.label || field.name);
      const placeholder = this._esc(field.placeholder || '');
      let inputHtml;

      if (field.type === 'select') {
        const options = (field.options || []).map(opt =>
          `<option value="${this._esc(opt.value)}">${this._esc(opt.label)}</option>`
        ).join('');
        inputHtml = `<select id="${fieldId}">${options}</select>`;
      } else if (field.type === 'checklist') {
        const options = field.options || [];
        const selectAllHtml = options.length > 1
          ? `<div style="display:flex;justify-content:flex-end;gap:14px;margin-bottom:4px">
              <a href="#" class="entity-select-all" data-target="${fieldId}" style="font-size:12px;color:var(--primary-color);text-decoration:none">Select all</a>
              <a href="#" class="entity-clear-all" data-target="${fieldId}" style="font-size:12px;color:var(--primary-color);text-decoration:none">Clear</a>
            </div>`
          : '';
        inputHtml = options.length
          ? `${selectAllHtml}<div id="${fieldId}" style="display:flex;flex-direction:column;gap:6px;max-height:200px;overflow-y:auto;border:1px solid var(--divider-color, #444);border-radius:6px;padding:8px 10px">
              ${options.map(opt => `
                <label style="display:flex;align-items:center;gap:8px;font-weight:400;font-size:13.5px;cursor:pointer">
                  <input type="checkbox" value="${this._esc(opt.value)}" style="width:auto;margin:0">
                  <span>${this._esc(opt.label)}</span>
                </label>
              `).join('')}
            </div>`
          : `<div id="${fieldId}" style="font-size:13px;color:var(--secondary-text-color)">No options</div>`;
      } else if (field.type === 'entity' && field.multiple) {
        const domainPrefix = `${field.domain}.`;
        const entities = Object.keys(this._hass.states || {})
          .filter(eid => eid.startsWith(domainPrefix))
          .map(eid => ({ id: eid, name: (this._hass.states[eid].attributes || {}).friendly_name || eid }))
          .sort((a, b) => a.name.localeCompare(b.name));
        // "Select all / Clear" toolbar: generic to any entity+multiple
        // field (not calendar-specific), so every add-on manifest that
        // uses this schema shape gets it for free -- wired up in
        // _openWidgetConfigModal alongside the other generic field wiring.
        const selectAllHtml = entities.length > 1
          ? `<div style="display:flex;justify-content:flex-end;gap:14px;margin-bottom:4px">
              <a href="#" class="entity-select-all" data-target="${fieldId}" style="font-size:12px;color:var(--primary-color);text-decoration:none">Select all</a>
              <a href="#" class="entity-clear-all" data-target="${fieldId}" style="font-size:12px;color:var(--primary-color);text-decoration:none">Clear</a>
            </div>`
          : '';
        inputHtml = entities.length
          ? `${selectAllHtml}<div id="${fieldId}" style="display:flex;flex-direction:column;gap:6px;max-height:160px;overflow-y:auto;border:1px solid var(--divider-color, #444);border-radius:6px;padding:8px 10px">
              ${entities.map(e => `
                <label style="display:flex;align-items:center;gap:8px;font-weight:400;font-size:13.5px;cursor:pointer">
                  <input type="checkbox" value="${this._esc(e.id)}" style="width:auto;margin:0">
                  <span>${this._esc(e.name)}</span>
                </label>
              `).join('')}
            </div>`
          : `<div id="${fieldId}" style="font-size:13px;color:var(--secondary-text-color)">No ${this._esc(field.domain)} entities found</div>`;
      } else if (field.type === 'entity') {
        const domainPrefix = `${field.domain}.`;
        const entities = Object.keys(this._hass.states || {})
          .filter(eid => eid.startsWith(domainPrefix))
          .map(eid => ({ id: eid, name: (this._hass.states[eid].attributes || {}).friendly_name || eid }))
          .sort((a, b) => a.name.localeCompare(b.name));
        const options = entities.map(e => `<option value="${this._esc(e.id)}">${this._esc(e.name)}</option>`).join('');
        inputHtml = entities.length
          ? `<select id="${fieldId}">${options}</select>`
          : `<select id="${fieldId}" disabled><option value="">No ${this._esc(field.domain)} entities found</option></select>`;
      } else if (field.type === 'json') {
        inputHtml = `<textarea id="${fieldId}" rows="5" style="width:100%;box-sizing:border-box;font-family:monospace;font-size:12px" placeholder="${placeholder}"></textarea>`;
      } else if (field.type === 'boolean') {
        // A plain checkbox, not squeezed into the same width:100% row shape
        // as text/select inputs -- label sits inline beside it instead of
        // above, since "Label: [long input]" reads oddly for a toggle.
        // Default value is applied by the generic default-fill loop
        // (_openWidgetConfigModal), same as every other field type.
        inputHtml = `<input type="checkbox" id="${fieldId}" style="width:auto;margin:0">`;
      } else {
        inputHtml = `<input type="text" id="${fieldId}" placeholder="${placeholder}">`;
      }

      const helpHtml = field.help
        ? `<div style="font-size:11px;color:var(--secondary-text-color);margin-top:4px;line-height:1.4">${this._escHelp(field.help)}</div>`
        : '';

      if (field.type === 'boolean') {
        return `
          <div class="modal-row" id="${idPrefix}-row-${field.name}" style="flex-direction:row;align-items:center;gap:8px">
            ${inputHtml}
            <label for="${fieldId}" style="margin:0">${label}</label>
            ${helpHtml}
          </div>
        `;
      }

      return `
        <div class="modal-row" id="${idPrefix}-row-${field.name}">
          <label for="${fieldId}">${label}</label>
          ${inputHtml}
          ${helpHtml}
        </div>
      `;
    }

    // Field-type-aware value get/set -- the generic engine (show_if,
    // defaults, restore-on-edit, submit) reads/writes through these instead
    // of a bare el.value, since a multi-select 'entity' field's element is a
    // checkbox-group container div, not a single value-bearing input, and a
    // 'boolean' field's element is a bare checkbox (el.value is always the
    // string "on", useless -- el.checked is the real state). Entity value
    // is a comma-joined list of entity ids.
    _getFieldValue(field, el) {
      if ((field.type === 'entity' && field.multiple) || field.type === 'checklist') {
        return [...el.querySelectorAll('input[type="checkbox"]:checked')].map(cb => cb.value).join(',');
      }
      if (field.type === 'boolean') {
        return el.checked;
      }
      return el.value;
    }

    _setFieldValue(field, el, value) {
      if ((field.type === 'entity' && field.multiple) || field.type === 'checklist') {
        const selected = new Set(
          Array.isArray(value)
            ? value.map(String)
            : String(value || '').split(',').map(s => s.trim()).filter(Boolean)
        );
        el.querySelectorAll('input[type="checkbox"]').forEach(cb => { cb.checked = selected.has(cb.value); });
        return;
      }
      if (field.type === 'boolean') {
        el.checked = !!value;
        return;
      }
      el.value = value;
    }


    // -----------------------------------------------------------------------
    // Skills (frame-agnostic content presets: Word/Joke/Quote/Scripture of
    // the Day, or a rotating photo feed/album) -- the "Daily Content" tab.
    // Unlike the retired per-instance xOTD model, a skill has no frame or
    // schedule of its own: it's created once here, then assigned to a wall
    // tile (see the wall image picker's Skills section), sent ad hoc to any
    // frame from this tab's "Send Now", or scheduled via the Schedules tab
    // -- all three reuse the same skill_id. Joke/Quote/Scripture/Word use
    // the xotd catalog pack's own config_schema (rendered generically, same
    // as any widget); image_feed/image_album have no catalog backing at all
    // -- their fields are hardcoded below, since those modes run entirely
    // in-process in the integration (see skills.py), never through a
    // downloaded script.
    // -----------------------------------------------------------------------

    _xotdContentModeLabel(mode) {
      return {
        joke: 'Joke of the Day',
        quote: 'Quote of the Day',
        scripture: 'Scripture of the Day',
        word: 'Word of the Day',
        image_feed: 'Image Feed',
        image_album: 'Image Album',
        agenda: 'Daily Agenda',
        newspaper: 'Daily Newspaper',
      }[mode] || mode;
    }

    // Shared between a skill's Daily Content card and its wall-tile
    // rendering (see _renderWallTileContent) so the same content type reads
    // the same everywhere.
    _skillIcon(contentMode) {
      return {
        joke: '😂',
        quote: '💬',
        scripture: '📖',
        word: '🔤',
        image_feed: '🖼',
        image_album: '🖼',
        agenda: '📅',
        newspaper: '🗞',
      }[contentMode] || '◈';
    }

    // One tile per content type -- clicking a tile opens the New Skill
    // modal with that type pre-selected. This is the entry point for
    // creating a skill now (there's no bare "+ New Skill" button); the
    // tile grid itself never changes with existing skills, so it's
    // rendered once at panel boot, not on every _renderXotdInstances().
    _xotdModeTileDefs() {
      return [
        { mode: 'joke', icon: this._skillIcon('joke'), desc: 'A daily dad joke, setup + punchline.' },
        { mode: 'quote', icon: this._skillIcon('quote'), desc: 'An inspirational quote, with author.' },
        { mode: 'scripture', icon: this._skillIcon('scripture'), desc: 'A daily Bible verse and reference.' },
        { mode: 'word', icon: this._skillIcon('word'), desc: 'A word, definition, and example.' },
        { mode: 'agenda', icon: this._skillIcon('agenda'), desc: 'Today’s calendar + weather on the frame.' },
        { mode: 'newspaper', icon: this._skillIcon('newspaper'), desc: 'Front-page newspaper from live headlines (portrait + landscape).' },
        { mode: 'image_feed', icon: this._skillIcon('image_feed'), desc: 'A daily web feed photo (NASA, Wikimedia, Bing).' },
        { mode: 'image_album', icon: this._skillIcon('image_album'), desc: 'A random pick from one of your albums.' },
      ];
    }

    _openWidgetTypeModal() {
      const overlay = this.shadowRoot.getElementById('widget-type-modal-overlay');
      if (!overlay) return;
      this._renderXotdModeTiles();
      overlay.style.display = 'flex';
    }

    _closeWidgetTypeModal() {
      const overlay = this.shadowRoot.getElementById('widget-type-modal-overlay');
      if (overlay) overlay.style.display = 'none';
    }

    _renderXotdModeTiles() {
      for (const gridId of ['xotd-mode-grid', 'xotd-mode-grid-widgets', 'xotd-mode-grid-widgets-modal']) {
        const grid = this.shadowRoot.getElementById(gridId);
        if (!grid) continue;
        grid.innerHTML = '';
        for (const def of this._xotdModeTileDefs()) {
          grid.appendChild(this._buildXotdModeTile(def));
        }
      }
    }

    _renderFeaturedWidgetCards() {
      const grid = this.shadowRoot.getElementById('addons-featured-widgets-grid');
      if (!grid) return;
      grid.innerHTML = '';
      // Surface the highest-value widgets on Expansion Packs root so they
      // are not buried only under "All widgets".
      const featured = [
        {
          mode: 'newspaper',
          icon: this._skillIcon('newspaper'),
          title: 'Daily Newspaper',
          desc: 'Authentic front page from live headlines. Pick topics and news sources.',
        },
        {
          mode: 'agenda',
          icon: this._skillIcon('agenda'),
          title: 'Daily Agenda',
          desc: 'Today’s calendar + weather on the frame.',
        },
        {
          mode: 'quote',
          icon: this._skillIcon('quote'),
          title: 'Quote of the Day',
          desc: 'An inspirational quote with author.',
        },
      ];
      for (const def of featured) {
        const el = document.createElement('div');
        el.className = 'card pack-card';
        el.style.cursor = 'pointer';
        el.innerHTML = `
          <div class="pack-cover" style="display:flex;align-items:center;justify-content:center;font-size:42px;min-height:120px;background:var(--secondary-background-color,#1c1c1c)">${def.icon}</div>
          <div class="pack-body" style="padding:12px 14px 14px">
            <div class="pack-name" style="font-weight:600;margin-bottom:4px">${this._esc(def.title)}</div>
            <div class="pack-desc" style="font-size:12px;color:var(--secondary-text-color);line-height:1.4">${this._esc(def.desc)}</div>
            <div class="btns-primary" style="margin-top:10px">
              <button type="button" class="btn-primary featured-widget-setup">Set up</button>
            </div>
          </div>
        `;
        const open = () => this._openXotdModal(null, def.mode);
        el.querySelector('.featured-widget-setup').addEventListener('click', (e) => {
          e.stopPropagation();
          open();
        });
        el.addEventListener('click', open);
        grid.appendChild(el);
      }
    }

    _buildXotdModeTile(def) {
      const el = document.createElement('div');
      el.className = 'card xotd-mode-tile';
      el.innerHTML = `
        <div class="xotd-mode-tile-icon">${def.icon}</div>
        <div class="xotd-mode-tile-title">${this._esc(this._xotdContentModeLabel(def.mode))}</div>
        <div class="xotd-mode-tile-desc">${this._esc(def.desc)}</div>
      `;
      el.addEventListener('click', () => {
        this._closeWidgetTypeModal();
        this._openXotdModal(null, def.mode);
      });
      return el;
    }

    _renderActiveSchedulesSection() {
      const container = this.shadowRoot.getElementById('active-schedules-list');
      if (!container) return;
      const schedules = this._schedules || [];
      const frames = this._frames || [];

      if (!schedules.length) {
        container.innerHTML = `
          <div class="empty" style="padding:16px;text-align:center">
            <div class="empty-icon">⏰</div>
            <h2 style="font-size:14px;margin:4px 0">No active schedules</h2>
            <p style="font-size:12px;color:var(--secondary-text-color);margin:0">Schedule a widget or scene to run daily on any frame.</p>
          </div>
        `;
        return;
      }

      container.innerHTML = '';
      for (const s of schedules) {
        const card = document.createElement('div');
        card.className = 'schedule-card-row';

        const sid = this._sid(s.schedule_id);
        let targetName = '';
        const targetEntryId = s.action && s.action.entry_ids ? s.action.entry_ids[0] : (s.action ? s.action.entry_id : null);
        if (targetEntryId) {
          const matchedFrame = frames.find(f => f.entryId === targetEntryId || f.entry_id === targetEntryId || f.id === targetEntryId);
          if (matchedFrame) targetName = matchedFrame.title;
        }

        const triggerStr = s.trigger ? (s.trigger.freq || s.trigger.type || 'schedule') : 'schedule';
        const triggerTime = s.trigger && s.trigger.time ? s.trigger.time : '';
        const timingText = triggerTime ? `${triggerStr} at ${triggerTime}` : triggerStr;

        const isEnabled = s.enabled !== false;
        const statusText = s.status === 'target_missing' ? 'Broken (Target Missing)' : (isEnabled ? 'Active' : 'Paused');
        const statusClass = s.status === 'target_missing' ? 'err' : (isEnabled ? 'ok' : 'muted');

        const nameHasArrow = (s.name || '').includes('→') || (s.name || '').includes('-->');
        const targetSpan = (targetName && !nameHasArrow) ? `<span style="font-size:12px;color:var(--secondary-text-color)">──> 🖼️ ${this._esc(targetName)}</span>` : '';

        card.innerHTML = `
          <div style="flex:1 1 auto;min-width:0">
            <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px;flex-wrap:wrap">
              <strong style="font-size:14px;color:var(--primary-text-color)">${this._esc(s.name || 'Schedule')}</strong>
              ${targetSpan}
              <span class="status-badge ${statusClass}" style="font-size:11px;padding:2px 6px;border-radius:4px;font-weight:500">${this._esc(statusText)}</span>
            </div>
            <div style="font-size:12px;color:var(--secondary-text-color)">
              ⏰ ${this._esc(timingText)}${s.next_fire_at ? ' · Next run: ' + this._esc(s.next_fire_at.slice(0, 16).replace('T', ' ')) : ''}
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex:0 0 auto">
            <button type="button" class="btn-primary btn-sm" id="sched-run-${sid}">▶ Run Now</button>
            <button type="button" class="btn-ghost btn-sm" id="sched-toggle-${sid}">${isEnabled ? '⏸️ Pause' : '▶ Resume'}</button>
            <button type="button" class="btn-ghost btn-sm" id="sched-delete-${sid}">🗑️</button>
          </div>
        `;

        card.querySelector(`#sched-run-${sid}`).addEventListener('click', async () => {
          const btn = card.querySelector(`#sched-run-${sid}`);
          btn.disabled = true;
          const prev = btn.textContent;
          btn.textContent = '⏳ …';
          try {
            if (s.action && s.action.type === 'skill' && s.action.skill_id && targetEntryId) {
              const resp = await fetch(`/api/digital_frames/skills/${encodeURIComponent(s.action.skill_id)}/send`, {
                method: 'POST',
                headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
                body: JSON.stringify({ entry_id: targetEntryId }),
              });
              const result = await resp.json().catch(() => ({}));
              if (!resp.ok && !result.success) throw new Error(result.message || 'Send failed');
            } else if (s.action && s.action.type === 'scene' && s.action.scene_id && targetEntryId) {
              const resp = await fetch(`/api/digital_frames/scenes/${encodeURIComponent(s.action.scene_id)}/send`, {
                method: 'POST',
                headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
                body: JSON.stringify({ entry_id: targetEntryId }),
              });
              const result = await resp.json().catch(() => ({}));
              if (!resp.ok && !result.success) throw new Error(result.message || 'Send failed');
            }
          } catch (err) {
            console.error('Schedule run failed:', err);
          } finally {
            btn.disabled = false;
            btn.textContent = prev;
          }
        });

        card.querySelector(`#sched-toggle-${sid}`).addEventListener('click', () => {
          this._setScheduleEnabled(s, !isEnabled);
        });

        card.querySelector(`#sched-delete-${sid}`).addEventListener('click', () => {
          this._deleteSchedule(s);
        });

        container.appendChild(card);
      }
    }


    async _loadXotdInstances() {
      const fb = this.shadowRoot.getElementById('xotd-fb');
      if (fb) fb.style.display = 'none';
      try {
        const resp = await fetch('/api/digital_frames/skills', { headers: this._authHeaders() });
        const result = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
        this._skills = result.skills || [];
      } catch (err) {
        console.error('[fraimic-panel] skills load failed:', err);
        this._skills = this._skills || [];
        if (fb) {
          fb.className = 'feedback err';
          fb.textContent = `Couldn't load skills: ${err.message}`;
          fb.style.display = 'block';
        }
      }
    }

    _renderXotdInstances() {
      const grid = this.shadowRoot.getElementById('xotd-grid');
      if (!grid) return;
      const skills = this._skills || [];

      if (!skills.length) {
        grid.className = 'lib-grid skill-grid';
        grid.innerHTML = `
          <div class="empty">
            <div class="empty-icon">◈</div>
            <h2>No live content yet</h2>
            <p>Pick a type above to create a joke, quote, scripture, word,
               or photo feed you can send to any frame, drop onto a wall
               tile, or schedule.</p>
          </div>
        `;
        return;
      }

      grid.className = 'lib-grid skill-grid';
      grid.innerHTML = '';
      for (const skill of skills) {
        grid.appendChild(this._buildXotdCard(skill));
      }
    }

    _buildXotdCard(skill) {
      const el = document.createElement('div');
      el.className = 'card pack-card skill-card';
      const sid = this._sid(skill.skill_id);
      const modeLabel = this._esc(this._xotdContentModeLabel(skill.content_mode));

      const activeSchedCount = (this._schedules || []).filter(s =>
        s.action && s.action.type === 'skill' && s.action.skill_id === skill.skill_id
      ).length;
      const schedBadge = activeSchedCount > 0
        ? `<div style="font-size:11px;color:var(--primary-color,#03a9f4);margin-top:2px">✓ Active in ${activeSchedCount} schedule${activeSchedCount > 1 ? 's' : ''}</div>`
        : '';

      const cfg = skill.config || {};
      let subLabel = '';
      if (skill.content_mode === 'image_album') {
        subLabel = `Album: ${this._esc(cfg.album || '')}`;
      } else if (skill.content_mode === 'image_feed') {
        const feedLabels = {
          nasa_apod: 'NASA APOD',
          wikimedia_potd: 'Wikimedia POTD',
          bing_wallpaper: 'Bing Daily Wallpaper',
          art_institute_chicago: 'Art Institute of Chicago',
          met_museum: 'The Met Museum',
          cleveland_museum: 'Cleveland Museum of Art',
          unsplash: 'Unsplash',
          nasa_earth_observatory: 'NASA Earth Observatory',
        };
        const prov = cfg.feed_provider || '';
        const provLabel = feedLabels[prov] || prov;
        const extra = prov === 'unsplash' && String(cfg.unsplash_query || '').trim()
          ? ` · ${String(cfg.unsplash_query).trim()}`
          : '';
        const overlayBadge = cfg.overlay_enabled ? ' · Info box' : '';
        subLabel = `Feed: ${this._esc(provLabel)}${this._esc(extra)}${overlayBadge}`;
      } else if (skill.content_mode === 'newspaper') {
        const paper = cfg.paper_name || 'The Daily Frame';
        const topics = String(cfg.topics || '').trim();
        const sources = String(cfg.sources || '').trim();
        const mix = cfg.news_mix || 'general';
        if (topics) {
          subLabel = `${this._esc(paper)} · topics: ${this._esc(topics)}`;
        } else if (sources) {
          subLabel = `${this._esc(paper)} · sources: ${this._esc(sources)}`;
        } else {
          subLabel = `${this._esc(paper)} · ${this._esc(mix)}`;
        }
      } else if (skill.content_mode !== 'agenda') {
        const styleLabels = {
          plain: 'Plain', ad_50s: '1950s Diner Ad', movie_poster: 'Movie Poster',
          neon_noir: 'Neon Sign', chalkboard: 'Cafe Chalkboard', gothic_gold: 'Gold Foil',
          pop_art: '60s Pop Art', nature_zen: 'Botanical Zen',
        };
        const sStyle = cfg.style || 'plain';
        const sLabel = styleLabels[sStyle] || sStyle;
        const aiBadge = cfg.use_ai_enhancement !== false ? ' ✨ AI' : '';
        subLabel = `Style: ${this._esc(sLabel)}${aiBadge}`;
      }

      const frameOptions = (this._frames || []).map(f =>
        `<option value="${f.entryId}">${this._esc(f.title)}</option>`
      ).join('');

      el.innerHTML = `
        <div class="skill-card-header">
          <div class="scene-card-title">${this._esc(skill.name)}</div>
          <button type="button" class="btn-ghost skill-delete-btn" id="xotd-delete-${sid}"
                  title="Delete this live content" aria-label="Delete ${this._esc(skill.name)}">🗑</button>
        </div>
        <div class="scene-card-summary">${modeLabel}${subLabel ? ' · ' + subLabel : ''}${schedBadge}</div>
        <div class="modal-row" style="margin-top:10px">
          <select id="xotd-send-frame-${sid}" ${this._frames.length ? '' : 'disabled'}>
            ${this._frames.length ? frameOptions : '<option value="">No frames available</option>'}
          </select>
        </div>
        <div class="modal-row" style="margin-top:6px;display:flex;gap:8px;align-items:center">
          <label style="font-size:11px;color:var(--secondary-text-color);white-space:nowrap">Daily at</label>
          <input type="time" id="xotd-schedule-time-${sid}" value="08:00" style="flex:1;min-width:0">
        </div>
        <div class="btns-primary" style="margin-top:6px">
          <button type="button" class="btn-primary" id="xotd-run-${sid}" ${this._frames.length ? '' : 'disabled'}>▶ Send Now</button>
          <button type="button" class="btn-ghost" id="xotd-schedule-${sid}" ${this._frames.length ? '' : 'disabled'} title="Create a daily schedule for the selected frame">Schedule daily</button>
        </div>
        <div class="btns-secondary">
          <button type="button" class="btn-ghost" id="xotd-edit-${sid}">✎ Edit</button>
        </div>
        <div class="feedback" id="xotd-card-fb-${sid}"></div>
      `;

      el.querySelector(`#xotd-run-${sid}`).addEventListener('click', () => this._runXotdInstanceNow(skill, el, sid));
      el.querySelector(`#xotd-schedule-${sid}`).addEventListener('click', () => this._quickScheduleLive(skill, el, sid));
      el.querySelector(`#xotd-edit-${sid}`).addEventListener('click', () => this._openXotdModal(skill));
      el.querySelector(`#xotd-delete-${sid}`).addEventListener('click', (e) => {
        e.stopPropagation();
        this._deleteXotdInstance(skill, el, sid);
      });

      return el;
    }

    async _quickScheduleLive(skill, el, sid) {
      const fb = el.querySelector(`#xotd-card-fb-${sid}`);
      const frameSel = el.querySelector(`#xotd-send-frame-${sid}`);
      const timeEl = el.querySelector(`#xotd-schedule-time-${sid}`);
      const entryId = frameSel && frameSel.value;
      const time = (timeEl && timeEl.value) || '08:00';
      if (!entryId) {
        fb.className = 'feedback err';
        fb.textContent = 'Choose a frame first.';
        fb.style.display = 'block';
        return;
      }
      const btn = el.querySelector(`#xotd-schedule-${sid}`);
      btn.disabled = true;
      const prev = btn.textContent;
      btn.textContent = '⏳ …';
      try {
        const resp = await fetch('/api/digital_frames/live/quick_setup', {
          method: 'POST',
          headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({
            skill_id: skill.skill_id,
            entry_ids: [entryId],
            time,
          }),
        });
        const result = await resp.json().catch(() => ({}));
        if (!resp.ok || !result.success) {
          throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
        }
        fb.className = 'feedback ok';
        fb.textContent = `Scheduled daily at ${time}.`;
        fb.style.display = 'block';
        if (typeof this._loadSchedules === 'function') {
          await this._loadSchedules();
          if (typeof this._renderActiveSchedulesSection === 'function') this._renderActiveSchedulesSection();
          if (typeof this._renderSchedules === 'function') this._renderSchedules();
        }
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Schedule failed: ${err.message}`;
        fb.style.display = 'block';
      } finally {
        btn.disabled = false;
        btn.textContent = prev;
      }
    }

    async _runXotdInstanceNow(skill, el, sid) {
      const btn = el.querySelector(`#xotd-run-${sid}`);
      const fb = el.querySelector(`#xotd-card-fb-${sid}`);
      const frameSel = el.querySelector(`#xotd-send-frame-${sid}`);
      const entryId = frameSel && frameSel.value;
      if (!entryId) {
        fb.className = 'feedback err';
        fb.textContent = 'Choose a frame to send to first.';
        fb.style.display = 'block';
        return;
      }

      btn.disabled = true;
      const prevText = btn.textContent;
      btn.textContent = '⏳ Sending…';

      try {
        const resp = await fetch(`/api/digital_frames/skills/${skill.skill_id}/send`, {
          method: 'POST',
          headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ entry_id: entryId }),
        });
        const result = await resp.json().catch(() => ({}));
        const single = (result.results && result.results[0]) || {};
        if (!single.queued && (!resp.ok || !result.success)) {
          const errMsg = single.message || result.message || resp.statusText;
          throw new Error(errMsg || `HTTP ${resp.status}`);
        }
        fb.className = 'feedback ok';
        fb.textContent = single.queued
          ? '⏳ Frame is asleep — queued, will send when it wakes.'
          : 'Sent!';
        fb.style.display = 'block';
        setTimeout(() => { fb.style.display = 'none'; }, 3000);
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Send failed: ${err.message}`;
        fb.style.display = 'block';
      } finally {
        btn.disabled = false;
        btn.textContent = prevText;
      }
    }

    // -----------------------------------------------------------------------
    // Compose message: its own modal (not the schema-driven _openXotdModal
    // engine, which is built around a skill's content_mode/config_schema
    // shape) -- a message is a fixed-shape, ephemeral send (text + style +

    _openMessageComposeModal() {
      const overlay = this.shadowRoot.getElementById('message-modal-overlay');
      const textInput = this.shadowRoot.getElementById('message-text-input');
      const styleSelect = this.shadowRoot.getElementById('message-style-select');
      const targetTypeSelect = this.shadowRoot.getElementById('message-target-type-select');
      const frameRow = this.shadowRoot.getElementById('message-target-frame-row');
      const sceneRow = this.shadowRoot.getElementById('message-target-scene-row');
      const wallRow = this.shadowRoot.getElementById('message-target-wall-row');
      const frameSelect = this.shadowRoot.getElementById('message-target-frame-select');
      const sceneSelect = this.shadowRoot.getElementById('message-target-scene-select');
      const wallSelect = this.shadowRoot.getElementById('message-target-wall-select');
      const saveCheckbox = this.shadowRoot.getElementById('message-save-to-library-checkbox');
      const saveHint = this.shadowRoot.getElementById('message-save-to-library-hint');
      const submitBtn = this.shadowRoot.getElementById('message-modal-submit');
      const cancelBtn = this.shadowRoot.getElementById('message-modal-cancel');
      const fb = this.shadowRoot.getElementById('message-modal-fb');

      textInput.value = '';
      styleSelect.value = 'plain';
      targetTypeSelect.value = 'frame';
      saveCheckbox.checked = false;
      saveCheckbox.disabled = false;
      saveHint.style.display = 'none';
      fb.style.display = 'none';

      frameSelect.innerHTML = this._frames
        .map(f => `<option value="${f.entryId}">${f.title}</option>`).join('');
      sceneSelect.innerHTML = this._scenes
        .map(s => `<option value="${s.scene_id}">${s.name}</option>`).join('');
      wallSelect.innerHTML = this._walls
        .map(w => `<option value="${w.wall_id}">${w.name}</option>`).join('');

      // Cloned+replaced before wiring, same idiom used elsewhere in this
      // file (e.g. the xotd modal's submit/cancel), so repeat opens never
      // stack duplicate listeners. Done before updateTargetRows is defined
      // so its closure reads the live (post-clone) element, not a
      // reference to the original node that's about to be detached.
      const newTargetTypeSelect = targetTypeSelect.cloneNode(true);
      targetTypeSelect.parentNode.replaceChild(newTargetTypeSelect, targetTypeSelect);
      newTargetTypeSelect.value = 'frame';

      const updateTargetRows = () => {
        const targetType = newTargetTypeSelect.value;
        frameRow.style.display = targetType === 'frame' ? '' : 'none';
        sceneRow.style.display = targetType === 'scene' ? '' : 'none';
        wallRow.style.display = targetType === 'wall' ? '' : 'none';
        const isScene = targetType === 'scene';
        saveCheckbox.disabled = isScene;
        if (isScene) saveCheckbox.checked = false;
        saveHint.style.display = isScene ? 'block' : 'none';
      };
      updateTargetRows();
      newTargetTypeSelect.addEventListener('change', updateTargetRows);

      const newSubmitBtn = submitBtn.cloneNode(true);
      submitBtn.parentNode.replaceChild(newSubmitBtn, submitBtn);
      const newCancelBtn = cancelBtn.cloneNode(true);
      cancelBtn.parentNode.replaceChild(newCancelBtn, cancelBtn);

      newCancelBtn.addEventListener('click', () => { overlay.style.display = 'none'; });

      newSubmitBtn.addEventListener('click', async () => {
        const messageText = textInput.value.trim();
        if (!messageText) {
          fb.className = 'feedback err';
          fb.textContent = 'Type a message first.';
          fb.style.display = 'block';
          return;
        }

        const targetType = newTargetTypeSelect.value;
        let target;
        if (targetType === 'frame') {
          if (!frameSelect.value) {
            fb.className = 'feedback err';
            fb.textContent = 'Choose a frame first.';
            fb.style.display = 'block';
            return;
          }
          target = { type: 'frame', entry_id: frameSelect.value };
        } else if (targetType === 'scene') {
          if (!sceneSelect.value) {
            fb.className = 'feedback err';
            fb.textContent = 'Choose a scene first.';
            fb.style.display = 'block';
            return;
          }
          target = { type: 'scene', scene_id: sceneSelect.value };
        } else {
          if (!wallSelect.value) {
            fb.className = 'feedback err';
            fb.textContent = 'Choose a wall first.';
            fb.style.display = 'block';
            return;
          }
          target = { type: 'wall', wall_id: wallSelect.value };
        }

        newSubmitBtn.disabled = true;
        const prevText = newSubmitBtn.textContent;
        newSubmitBtn.textContent = '⏳ Sending…';

        try {
          const resp = await fetch('/api/digital_frames/messages/send', {
            method: 'POST',
            headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message_text: messageText,
              style: styleSelect.value,
              target,
              save_to_library: saveCheckbox.checked && !saveCheckbox.disabled,
            }),
          });
          const result = await resp.json().catch(() => ({}));
          const results = result.results || [];
          const failed = results.filter((r) => !r.success && !r.queued);
          const queued = results.filter((r) => r.queued);
          if (!resp.ok || (!result.success && failed.length)) {
            const errMsg = (failed[0] && failed[0].message) || result.message || resp.statusText;
            throw new Error(errMsg || `HTTP ${resp.status}`);
          }
          fb.className = 'feedback ok';
          fb.textContent = result.saved_image_id
            ? 'Sent and saved to library!'
            : queued.length
              ? '⏳ Some frames are asleep — queued, will send when they wake.'
              : 'Sent!';
          fb.style.display = 'block';
          setTimeout(() => { overlay.style.display = 'none'; }, 1200);
        } catch (err) {
          fb.className = 'feedback err';
          fb.textContent = `Send failed: ${err.message}`;
          fb.style.display = 'block';
        } finally {
          newSubmitBtn.disabled = false;
          newSubmitBtn.textContent = prevText;
        }
      });

      overlay.style.display = 'flex';
    }

    async _deleteXotdInstance(skill, el, sid) {
      if (!window.confirm(
        `Delete "${skill.name}"?\n\nWall tiles and schedules that use this live content will stop working until you pick something else.`
      )) return;

      const btn = el.querySelector(`#xotd-delete-${sid}`);
      const fb = el.querySelector(`#xotd-card-fb-${sid}`);
      if (btn) {
        btn.disabled = true;
        btn.textContent = '⏳ Deleting…';
      }

      try {
        // Encode skill_id — built-in ids are safe, custom ids may not be.
        const skillPath = encodeURIComponent(skill.skill_id);
        const resp = await fetch(`/api/digital_frames/skills/${skillPath}`, {
          method: 'DELETE', headers: this._authHeaders(),
        });
        const result = await resp.json().catch(() => ({}));
        if (!resp.ok || !result.success) {
          throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
        }
        // Optimistic remove so the card disappears even if list reload races.
        this._skills = (this._skills || []).filter((s) => s.skill_id !== skill.skill_id);
        await this._loadXotdInstances();
        this._renderXotdInstances();
      } catch (err) {
        if (fb) {
          fb.className = 'feedback err';
          fb.textContent = `Delete failed: ${err.message}`;
          fb.style.display = 'block';
        }
        if (btn) {
          btn.disabled = false;
          btn.textContent = '🗑 Delete';
        }
      }
    }

    // The 4 text modes' fields come from the xotd catalog pack's own
    // config_schema (content_mode field skipped -- this synthetic selector
    // supersedes it). image_feed/image_album have no catalog backing since
    // those modes never run a downloaded script; their fields are
    // hardcoded here instead.
    _xotdContentModeField() {
      return {
        name: 'content_mode', type: 'select', label: 'Content Type', default: 'quote',
        options: [
          { value: 'joke', label: 'Joke of the Day' },
          { value: 'quote', label: 'Quote of the Day' },
          { value: 'scripture', label: 'Scripture of the Day' },
          { value: 'word', label: 'Word of the Day' },
          { value: 'agenda', label: 'Daily Agenda' },
          { value: 'newspaper', label: 'Daily Newspaper' },
          { value: 'image_feed', label: 'Image Feed' },
          { value: 'image_album', label: 'Image Album' },
        ],
      };
    }

    _newspaperTopicOptions() {
      return [
        { value: 'world', label: 'World' },
        { value: 'national', label: 'National / US' },
        { value: 'politics', label: 'Politics' },
        { value: 'tech', label: 'Tech' },
        { value: 'business', label: 'Business' },
        { value: 'science', label: 'Science' },
        { value: 'sports', label: 'Sports' },
        { value: 'entertainment', label: 'Entertainment' },
        { value: 'gossip', label: 'Gossip / TMZ-style' },
        { value: 'health', label: 'Health' },
      ];
    }

    _newspaperSourceOptions() {
      // Short curated list — backend expands aliases (e.g. google → topic
      // section feeds; bbc → top + world). Keep this list small on purpose.
      return [
        { value: 'bbc', label: 'BBC' },
        { value: 'cnn', label: 'CNN' },
        { value: 'fox', label: 'Fox News' },
        { value: 'google', label: 'Google News' },
        { value: 'npr', label: 'NPR' },
        { value: 'nyt', label: 'New York Times' },
        { value: 'reuters', label: 'Reuters' },
        { value: 'ap', label: 'Associated Press' },
        { value: 'techcrunch', label: 'TechCrunch' },
        { value: 'tmz', label: 'TMZ' },
        { value: 'espn', label: 'ESPN' },
      ];
    }

    // Preset → topic list. Choosing a preset re-checks the Topics boxes;
    // users can still fine-tune after.
    _newspaperMixTopics(mix) {
      return {
        general: ['world', 'national', 'politics', 'tech'],
        tech: ['tech', 'science', 'business'],
        politics: ['politics', 'national', 'world'],
        gossip: ['gossip', 'entertainment'],
        world: ['world', 'national'],
        business: ['business', 'tech', 'national'],
        science: ['science', 'tech', 'health'],
        sports: ['sports', 'national'],
        entertainment: ['entertainment', 'gossip'],
        custom: [],
      }[mix] || ['world', 'national', 'politics', 'tech'];
    }

    _xotdNewspaperFields() {
      return [
        {
          name: 'paper_name', type: 'string', label: 'Paper name (masthead)',
          default: 'The Daily Frame',
          placeholder: 'The Daily Frame',
        },
        {
          name: 'edition', type: 'string', label: 'Edition line',
          default: 'Morning Edition',
          placeholder: 'Morning Edition',
        },
        {
          name: 'news_mix', type: 'select', label: 'Quick preset', default: 'general',
          options: [
            { value: 'general', label: 'General (world + national + politics + tech)' },
            { value: 'tech', label: 'Tech focus' },
            { value: 'politics', label: 'Politics focus' },
            { value: 'gossip', label: 'Gossip / TMZ style' },
            { value: 'world', label: 'World news' },
            { value: 'business', label: 'Business' },
            { value: 'science', label: 'Science' },
            { value: 'sports', label: 'Sports' },
            { value: 'entertainment', label: 'Entertainment' },
            { value: 'custom', label: 'Custom (use checkboxes only)' },
          ],
          help: 'Applies a starting topic set. Then pick Topics and Sources below.',
        },
        {
          name: 'topics', type: 'checklist', label: 'Topics',
          default: 'world,national,politics,tech',
          options: this._newspaperTopicOptions(),
          help: 'Which beats fill the front page. At least one topic or source is required.',
        },
        {
          name: 'sources', type: 'checklist', label: 'News sources',
          default: '',
          options: this._newspaperSourceOptions(),
          help: 'Optional. Leave empty for automatic desks per topic. Pick specific outlets (BBC, CNN, Fox, Google News, …) to limit the paper to those feeds.',
        },
        {
          name: 'custom_rss_url', type: 'string', label: 'Custom RSS/Atom URL (optional)',
          required: false,
          placeholder: 'https://example.com/feed.xml',
        },
        {
          name: 'max_stories', type: 'string', label: 'Max stories (3–14)',
          default: '10',
          placeholder: '10',
        },
      ];
    }

    _xotdAgendaFields() {
      const calEntities = (this._hass && this._hass.states)
        ? Object.keys(this._hass.states).filter((id) => id.startsWith('calendar.')).sort()
        : [];
      const entityOptions = calEntities.map((id) => ({ value: id, label: id }));
      return [
        {
          name: 'calendar_source', type: 'select', label: 'Calendar source', default: 'ha',
          options: [
            { value: 'ha', label: 'Home Assistant calendars' },
            { value: 'ical', label: 'iCal URL' },
          ],
        },
        {
          name: 'ha_calendar_entities', type: 'entity', domain: 'calendar', multiple: true,
          label: 'Calendars', required: false,
          show_if: { field: 'calendar_source', equals: 'ha' },
          options: entityOptions,
        },
        {
          name: 'calendar_url', type: 'string', label: 'iCal URL', required: false,
          placeholder: 'https://…/basic.ics',
          show_if: { field: 'calendar_source', equals: 'ical' },
        },
        {
          name: 'zip_code', type: 'string', label: 'Weather location (city or ZIP)', required: false,
          placeholder: 'Leave blank to use HA home coordinates',
        },
        {
          name: 'temp_unit', type: 'select', label: 'Temperature unit', default: 'fahrenheit',
          options: [
            { value: 'fahrenheit', label: 'Fahrenheit' },
            { value: 'celsius', label: 'Celsius' },
          ],
        },
      ];
    }

    _xotdImageFields() {
      const albumOptions = (this._albums || []).map(a => ({ value: a.name, label: a.name }));
      return [
        {
          name: 'feed_provider', type: 'select', label: 'Feed', default: 'nasa_apod',
          show_if: { field: 'content_mode', equals: 'image_feed' },
          options: [
            { value: 'nasa_apod', label: 'NASA Astronomy Picture of the Day' },
            { value: 'wikimedia_potd', label: 'Wikimedia Picture of the Day' },
            { value: 'bing_wallpaper', label: 'Bing Daily Wallpaper' },
            { value: 'art_institute_chicago', label: 'Art Institute of Chicago (Artwork of the Day)' },
            { value: 'met_museum', label: 'The Met Museum (Highlight of the Day)' },
            { value: 'cleveland_museum', label: 'Cleveland Museum of Art (Open Access)' },
            { value: 'unsplash', label: 'Unsplash (Daily Photo)' },
            { value: 'nasa_earth_observatory', label: 'NASA Earth Observatory (Image of the Day)' },
          ],
        },
        {
          name: 'nasa_api_key', type: 'string', label: 'NASA API Key (optional)', required: false,
          placeholder: 'Leave blank to use DEMO_KEY',
          show_if: [
            { field: 'content_mode', equals: 'image_feed' },
            { field: 'feed_provider', equals: 'nasa_apod' },
          ],
        },
        {
          name: 'unsplash_access_key', type: 'string', label: 'Unsplash Access Key', required: true,
          placeholder: 'Free Access Key from unsplash.com/developers',
          show_if: [
            { field: 'content_mode', equals: 'image_feed' },
            { field: 'feed_provider', equals: 'unsplash' },
          ],
        },
        {
          name: 'unsplash_query', type: 'string', label: 'Unsplash Topic / Search (optional)', required: false,
          placeholder: 'e.g. nature, architecture, mountains',
          show_if: [
            { field: 'content_mode', equals: 'image_feed' },
            { field: 'feed_provider', equals: 'unsplash' },
          ],
        },
        {
          name: 'overlay_enabled', type: 'boolean', label: 'Show Metadata Info Box Overlay (title, date, artist/source)', default: false,
          show_if: { field: 'content_mode', equals: 'image_feed' },
        },
        {
          name: 'overlay_position', type: 'select', label: 'Info Box Placement', default: 'bottom_left',
          show_if: [
            { field: 'content_mode', equals: 'image_feed' },
            { field: 'overlay_enabled', equals: true },
          ],
          options: [
            { value: 'bottom_left', label: 'Bottom Left' },
            { value: 'bottom_center', label: 'Bottom Center' },
            { value: 'bottom_right', label: 'Bottom Right' },
            { value: 'top_left', label: 'Top Left' },
            { value: 'top_center', label: 'Top Center' },
            { value: 'top_right', label: 'Top Right' },
          ],
        },
        {
          name: 'overlay_style', type: 'select', label: 'Info Box Style', default: 'museum_placard',
          show_if: [
            { field: 'content_mode', equals: 'image_feed' },
            { field: 'overlay_enabled', equals: true },
          ],
          options: [
            { value: 'museum_placard', label: 'Museum Placard' },
            { value: 'shadow_box', label: 'Shadow Box (Translucent Overlay)' },
            { value: 'solid_light', label: 'Bold Text on Solid Light' },
            { value: 'solid_dark', label: 'Bold Text on Solid Dark' },
          ],
        },
        {
          name: 'album', type: 'select', label: 'Album',
          show_if: { field: 'content_mode', equals: 'image_album' },
          options: albumOptions.length ? albumOptions : [{ value: '', label: 'No albums available' }],
        },
      ];
    }

    _xotdStyleFields() {
      return [
        {
          name: 'style', type: 'select', label: 'Visual Style', default: 'neon_noir',
          options: [
            { value: 'plain', label: 'Plain (Classic Minimalist)' },
            { value: 'ad_50s', label: '1950s Diner Ad' },
            { value: 'movie_poster', label: 'Movie Poster' },
            { value: 'neon_noir', label: 'Neon Sign (Cyberpunk)' },
            { value: 'chalkboard', label: 'Cafe Chalkboard' },
            { value: 'gothic_gold', label: 'Gold Foil & Velvet' },
            { value: 'pop_art', label: '60s Pop Art' },
            { value: 'nature_zen', label: 'Botanical Zen' },
          ],
        },
        {
          name: 'use_ai_enhancement', type: 'boolean', label: '✨ AI Visual Enhancement (Uses HA AI Image Generator when available)', default: true,
        },
      ];
    }

    _openXotdModal(instance, presetMode) {
      const overlay = this.shadowRoot.getElementById('xotd-modal-overlay');
      const title = this.shadowRoot.getElementById('xotd-modal-title');
      const fieldsContainer = this.shadowRoot.getElementById('xotd-modal-fields');
      const submitBtn = this.shadowRoot.getElementById('xotd-modal-submit');
      const fb = this.shadowRoot.getElementById('xotd-modal-fb');

      fb.style.display = 'none';
      title.textContent = instance
        ? `Edit "${instance.name}"`
        : `New ${this._xotdContentModeLabel(presetMode || 'quote')} Skill`;
      submitBtn.disabled = false;
      submitBtn.textContent = instance ? 'Save Changes' : 'Create';

      const xotdPack = (this._scenePacks || []).find(p => p.id === 'xotd');
      const catalogSchema = (xotdPack && xotdPack.config_schema || []).filter(f => f.name !== 'content_mode');
      const contentModeField = this._xotdContentModeField();
      if (!instance && presetMode) contentModeField.default = presetMode;
      const styleFields = this._xotdStyleFields();
      const imageFields = this._xotdImageFields();
      const agendaFields = this._xotdAgendaFields();
      const newspaperFields = this._xotdNewspaperFields();
      const allFields = [contentModeField, ...catalogSchema, ...styleFields, ...imageFields, ...agendaFields, ...newspaperFields];

      let html = `
        <div class="modal-row">
          <label for="xotd-name">Name</label>
          <input type="text" id="xotd-name" placeholder="e.g. Word of the Day">
        </div>
      `;

      html += this._renderConfigField(contentModeField, 'xotd');

      // Wrapped in their own containers (rather than relying on each
      // field's own show_if) since NONE of these fields apply for the two
      // image modes -- the catalog schema's own content_mode field never
      // includes them (they have no script/catalog backing at all), so
      // fields like theme/drop_cap that intentionally have no per-field
      // show_if (they apply to all 4 text modes) would otherwise render
      // for an image skill too.
      html += `<div id="xotd-text-fields-wrap">`;
      for (const field of catalogSchema) html += this._renderConfigField(field, 'xotd');
      for (const field of styleFields) html += this._renderConfigField(field, 'xotd');
      html += `</div>`;
      html += `<div id="xotd-image-fields-wrap">`;
      for (const field of imageFields) html += this._renderConfigField(field, 'xotd');
      html += `</div>`;
      html += `<div id="xotd-agenda-fields-wrap">`;
      for (const field of agendaFields) html += this._renderConfigField(field, 'xotd');
      html += `</div>`;
      html += `<div id="xotd-newspaper-fields-wrap">`;
      for (const field of newspaperFields) html += this._renderConfigField(field, 'xotd');
      html += `</div>`;

      fieldsContainer.innerHTML = html;

      // Generic "Select all / Clear" toolbar wiring, same as the widget
      // modal -- no current xotd field uses type:entity,multiple:true, but
      // this keeps that combination working for free if one ever does.
      fieldsContainer.querySelectorAll('.entity-select-all, .entity-clear-all').forEach(link => {
        link.addEventListener('click', (e) => {
          e.preventDefault();
          const container = this.shadowRoot.getElementById(link.dataset.target);
          if (!container) return;
          const checkAll = link.classList.contains('entity-select-all');
          container.querySelectorAll('input[type="checkbox"]').forEach(cb => { cb.checked = checkAll; });
          container.dispatchEvent(new Event('change'));
        });
      });

      const fieldEls = {};
      const fieldsByName = {};
      for (const field of allFields) {
        fieldsByName[field.name] = field;
        const el = this.shadowRoot.getElementById(`xotd-field-${field.name}`);
        if (el) fieldEls[field.name] = el;
      }

      const textFieldsWrap = this.shadowRoot.getElementById('xotd-text-fields-wrap');
      const imageFieldsWrap = this.shadowRoot.getElementById('xotd-image-fields-wrap');
      const agendaFieldsWrap = this.shadowRoot.getElementById('xotd-agenda-fields-wrap');
      const newspaperFieldsWrap = this.shadowRoot.getElementById('xotd-newspaper-fields-wrap');
      const isImageMode = (mode) => mode === 'image_feed' || mode === 'image_album';
      const isAgendaMode = (mode) => mode === 'agenda';
      const isNewspaperMode = (mode) => mode === 'newspaper';
      const isTextMode = (mode) => !isImageMode(mode) && !isAgendaMode(mode) && !isNewspaperMode(mode);

      const matchesShowIf = (cond, values) => {
        if (!cond) return true;
        if (Array.isArray(cond)) return cond.every(c => values[c.field] === c.equals);
        return values[cond.field] === cond.equals;
      };

      const updateConditionalRows = () => {
        const values = {};
        for (const [name, el] of Object.entries(fieldEls)) values[name] = this._getFieldValue(fieldsByName[name], el);
        const mode = values.content_mode;
        textFieldsWrap.style.display = isTextMode(mode) ? 'block' : 'none';
        imageFieldsWrap.style.display = isImageMode(mode) ? 'block' : 'none';
        if (agendaFieldsWrap) agendaFieldsWrap.style.display = isAgendaMode(mode) ? 'block' : 'none';
        if (newspaperFieldsWrap) newspaperFieldsWrap.style.display = isNewspaperMode(mode) ? 'block' : 'none';
        for (const field of allFields) {
          if (!field.show_if) continue;
          const row = this.shadowRoot.getElementById(`xotd-row-${field.name}`);
          if (row) row.style.display = matchesShowIf(field.show_if, values) ? 'block' : 'none';
        }
      };

      for (const field of allFields) {
        if (field.default !== undefined && fieldEls[field.name]) {
          this._setFieldValue(field, fieldEls[field.name], field.default);
        }
      }
      for (const el of Object.values(fieldEls)) {
        el.addEventListener('change', updateConditionalRows);
      }

      // Newspaper: changing the quick preset re-checks Topics so users get
      // a sensible starting set, then can multi-select further.
      if (fieldEls.news_mix && fieldEls.topics && fieldsByName.topics) {
        fieldEls.news_mix.addEventListener('change', () => {
          const mix = this._getFieldValue(fieldsByName.news_mix, fieldEls.news_mix);
          if (mix === 'custom') return;
          const topics = this._newspaperMixTopics(mix).join(',');
          this._setFieldValue(fieldsByName.topics, fieldEls.topics, topics);
        });
      }

      const nameInput = this.shadowRoot.getElementById('xotd-name');

      if (instance) {
        nameInput.value = instance.name || '';
        if (fieldEls.content_mode) {
          this._setFieldValue(contentModeField, fieldEls.content_mode, instance.content_mode);
        }
        const config = instance.config || {};
        for (const [name, el] of Object.entries(fieldEls)) {
          if (name === 'content_mode') continue;
          if (config[name] !== undefined) this._setFieldValue(fieldsByName[name], el, config[name]);
        }
        // Seeded daily_newspaper may have empty topics; fill from mix so
        // the checkboxes aren't blank on first edit.
        if (
          instance.content_mode === 'newspaper'
          && fieldEls.topics
          && fieldsByName.topics
          && !String(config.topics || '').trim()
        ) {
          const mix = (config.news_mix || 'general').trim().toLowerCase();
          this._setFieldValue(
            fieldsByName.topics,
            fieldEls.topics,
            this._newspaperMixTopics(mix).join(','),
          );
        }
      } else {
        nameInput.value = this._xotdContentModeLabel(presetMode || 'quote');
        if (presetMode === 'newspaper' && fieldEls.topics && fieldsByName.topics) {
          this._setFieldValue(
            fieldsByName.topics,
            fieldEls.topics,
            this._newspaperMixTopics('general').join(','),
          );
        }
      }

      updateConditionalRows();

      const submitHandler = async () => {
        const name = nameInput.value.trim();
        if (!name) {
          fb.textContent = 'Please give this skill a name.';
          fb.className = 'feedback err';
          fb.style.display = 'block';
          return;
        }

        const values = {};
        for (const [name, el] of Object.entries(fieldEls)) {
          const raw = this._getFieldValue(fieldsByName[name], el);
          values[name] = typeof raw === 'string' ? raw.trim() : raw;
        }

        const contentMode = values.content_mode;
        const config = {};

        // Built explicitly from contentMode (not from each field's own
        // computed visibility) so a hidden field's stale leftover value
        // from a previously-selected mode never leaks into the payload.
        if (isImageMode(contentMode)) {
          for (const field of imageFields) {
            const visible = matchesShowIf(field.show_if, values);
            if (!visible) continue;
            const val = values[field.name];
            if (field.required && !val) {
              fb.textContent = `${field.label || field.name} is required.`;
              fb.className = 'feedback err';
              fb.style.display = 'block';
              return;
            }
            config[field.name] = val;
          }
          if (contentMode === 'image_album' && !config.album) {
            fb.textContent = 'Please choose an album.';
            fb.className = 'feedback err';
            fb.style.display = 'block';
            return;
          }
        } else if (isAgendaMode(contentMode)) {
          for (const field of agendaFields) {
            const visible = !field.show_if || values[field.show_if.field] === field.show_if.equals;
            if (!visible) continue;
            config[field.name] = values[field.name];
          }
          config.weather_enabled = true;
        } else if (isNewspaperMode(contentMode)) {
          for (const field of newspaperFields) {
            const visible = !field.show_if || values[field.show_if.field] === field.show_if.equals;
            if (!visible) continue;
            config[field.name] = values[field.name];
          }
          const hasTopics = String(config.topics || '').trim();
          const hasSources = String(config.sources || '').trim();
          const hasCustom = String(config.custom_rss_url || '').trim();
          if (!hasTopics && !hasSources && !hasCustom) {
            fb.textContent = 'Select at least one topic or news source (or add a custom RSS URL).';
            fb.className = 'feedback err';
            fb.style.display = 'block';
            return;
          }
        } else {
          for (const field of catalogSchema) {
            const visible = !field.show_if || values[field.show_if.field] === field.show_if.equals;
            const val = values[field.name];
            if (field.required && visible && !val) {
              fb.textContent = `${field.label || field.name} is required.`;
              fb.className = 'feedback err';
              fb.style.display = 'block';
              return;
            }
            if (field.type === 'json' && visible && val) {
              try {
                JSON.parse(val);
              } catch (e) {
                fb.textContent = `${field.label || field.name} must be valid JSON.`;
                fb.className = 'feedback err';
                fb.style.display = 'block';
                return;
              }
            }
            config[field.name] = val;
          }
          for (const field of styleFields) {
            config[field.name] = values[field.name];
          }
        }

        const payload = { name, content_mode: contentMode, config };

        newSubmitBtn.disabled = true;
        newSubmitBtn.textContent = instance ? 'Saving…' : 'Creating…';

        try {
          const url = instance ? `/api/digital_frames/skills/${instance.skill_id}` : '/api/digital_frames/skills';
          const resp = await fetch(url, {
            method: 'POST',
            headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const result = await resp.json().catch(() => ({}));
          if (!resp.ok || !result.success) {
            throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
          }

          overlay.style.display = 'none';
          await this._loadXotdInstances();
          this._renderXotdInstances();
        } catch (err) {
          fb.textContent = `${instance ? 'Save' : 'Create'} failed: ${err.message}`;
          fb.className = 'feedback err';
          fb.style.display = 'block';
          newSubmitBtn.disabled = false;
          newSubmitBtn.textContent = instance ? 'Save Changes' : 'Create';
        }
      };

      const newSubmitBtn = submitBtn.cloneNode(true);
      submitBtn.parentNode.replaceChild(newSubmitBtn, submitBtn);
      newSubmitBtn.addEventListener('click', submitHandler);

      const cancelBtn = this.shadowRoot.getElementById('xotd-modal-cancel');
      const newCancelBtn = cancelBtn.cloneNode(true);
      cancelBtn.parentNode.replaceChild(newCancelBtn, cancelBtn);
      newCancelBtn.addEventListener('click', () => {
        overlay.style.display = 'none';
      });

      overlay.style.display = 'flex';
    }


    async _installPack(pack, el, sid, { createScene = true } = {}) {
      const btn = el.querySelector(
        createScene ? `#pack-install-${sid}` : `#pack-install-lib-${sid}`
      ) || el.querySelector(`#pack-install-${sid}`);
      const otherBtn = el.querySelector(
        createScene ? `#pack-install-lib-${sid}` : `#pack-install-${sid}`
      );
      const fb  = el.querySelector(`#pack-card-fb-${sid}`);
      const prevText = btn ? btn.textContent : 'Install';
      if (btn) {
        btn.disabled = true;
        btn.textContent = '⏳ Installing…';
      }
      if (otherBtn) otherBtn.disabled = true;

      try {
        const resp = await fetch(`/api/digital_frames/scene_packs/${pack.id}/install`, {
          method: 'POST',
          headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ create_scene: !!createScene }),
        });
        const result = await resp.json().catch(() => ({}));
        if (!resp.ok || !result.success) {
          throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
        }

        // Rebuild every section this touches -- new album + photos in the
        // library, a new scene, and this pack's own card flipping to its
        // "installed" state -- so nothing needs a page reload.
        await this._loadAlbums();
        this._renderLibrary();
        await this._loadScenes();
        this._renderWallScenePicker();
        await this._loadScenePacks();
        this._renderScenePacks();

        const pageFb = this.shadowRoot.getElementById('pack-fb');
        if (pageFb && !(result.errors && result.errors.length)) {
          pageFb.className = 'feedback ok';
          pageFb.textContent = result.scene_created
            ? `"${pack.name}" added to the library and a scene was created.`
            : `"${pack.name}" added to the library (no scene).`;
          pageFb.style.display = 'block';
          setTimeout(() => { pageFb.style.display = 'none'; }, 5000);
        }

        // A partial install still reports success (some images did make
        // it in) -- surface it on the page-level banner rather than the
        // per-card one, since _renderScenePacks() just tore down the card
        // this callback's `fb` reference pointed at.
        if (result.errors && result.errors.length) {
          const total = result.images_added + result.errors.length;
          pageFb.className = 'feedback err';
          pageFb.textContent = `"${pack.name}" installed ${result.images_added} of ${total} images -- `
            + `failed: ${result.errors.map(e => e.filename).join(', ')}. Remove and try again, `
            + `or add the missing images to the album manually.`;
          pageFb.style.display = 'block';
        }
      } catch (err) {
        if (fb) {
          fb.className = 'feedback err';
          fb.textContent = `Install failed: ${err.message}`;
          fb.style.display = 'block';
        }
        if (btn) {
          btn.disabled = false;
          btn.textContent = prevText;
        }
        if (otherBtn) otherBtn.disabled = false;
      }
    }

    async _syncPack(pack, el, sid) {
      const btn = el.querySelector(`#pack-sync-${sid}`);
      const fb  = el.querySelector(`#pack-card-fb-${sid}`);
      const prevText = btn.textContent;
      btn.disabled = true;
      btn.textContent = '⏳ Syncing…';

      try {
        const resp = await fetch(`/api/digital_frames/scene_packs/${pack.id}/sync`, {
          method: 'POST', headers: this._authHeaders(),
        });
        const result = await resp.json().catch(() => ({}));
        if (!resp.ok || !result.success) {
          throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
        }

        await this._loadAlbums();
        this._renderLibrary();
        await this._loadScenePacks();
        this._renderScenePacks();

        // _renderScenePacks() just tore down the card this callback's `fb`
        // reference pointed at, same as _installPack -- use the page-level
        // banner instead.
        const pageFb = this.shadowRoot.getElementById('pack-fb');
        if (result.errors && result.errors.length) {
          pageFb.className = 'feedback err';
          pageFb.textContent = `"${pack.name}" sync added ${result.images_added} image(s), but `
            + `failed: ${result.errors.map(e => e.filename).join(', ')}. Try syncing again later.`;
        } else if (result.images_added > 0) {
          pageFb.className = 'feedback ok';
          pageFb.textContent = `"${pack.name}": added ${result.images_added} missing/new image(s) `
            + `to the album. The scene wasn't changed -- edit it manually if you want them in rotation.`;
        } else {
          pageFb.className = 'feedback ok';
          pageFb.textContent = `"${pack.name}" is already up to date.`;
        }
        pageFb.style.display = 'block';
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Sync failed: ${err.message}`;
        fb.style.display = 'block';
        btn.disabled = false;
        btn.textContent = prevText;
      }
    }

    async _uninstallPack(pack, el, sid) {
      if (!window.confirm(`Remove pack "${pack.name}"? This deletes the images and scene it added.`)) return;

      const btn = el.querySelector(`#pack-remove-${sid}`);
      const fb  = el.querySelector(`#pack-card-fb-${sid}`);
      btn.disabled = true;
      btn.textContent = '⏳ Removing…';

      try {
        const resp = await fetch(`/api/digital_frames/scene_packs/${pack.id}`, {
          method: 'DELETE', headers: this._authHeaders(),
        });
        const result = await resp.json().catch(() => ({}));
        if (!resp.ok || !result.success) {
          throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
        }

        await this._loadAlbums();
        this._renderLibrary();
        await this._loadScenes();
        this._renderWallScenePicker();
        await this._loadScenePacks();
        this._renderScenePacks();
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Remove failed: ${err.message}`;
        fb.style.display = 'block';
        btn.disabled = false;
        btn.textContent = '🗑 Remove';
      }
    }

    // -----------------------------------------------------------------------
    // Scene pack preview -- a read-only, album-style gallery over a pack's
    // images. No send-to-frame here; it's just for browsing before installing.
    // -----------------------------------------------------------------------

    _wirePackPreview() {
      const root = this.shadowRoot;
      root.getElementById('pack-preview-close').addEventListener('click', () => this._closePackPreview());
      root.getElementById('pack-preview-prev').addEventListener('click', () => this._packPreviewStep(-1));
      root.getElementById('pack-preview-next').addEventListener('click', () => this._packPreviewStep(1));
      // Clicking the empty space around the photo (the greyed-out stage,
      // or the overlay's own margins) closes the viewer -- the standard
      // lightbox dismissal. Clicks on the image itself and the nav arrows
      // have their own targets and don't match.
      root.getElementById('pack-preview-stage').addEventListener('click', (e) => {
        if (e.target.id === 'pack-preview-stage') this._closePackPreview();
      });
      root.getElementById('pack-preview-overlay').addEventListener('click', (e) => {
        if (e.target.id === 'pack-preview-overlay') this._closePackPreview();
      });

      // Bound at window, not shadowRoot -- keydown only bubbles to a
      // shadowRoot listener if focus is already inside the shadow tree,
      // which isn't guaranteed here (the pack cover that opened this modal
      // doesn't take focus). Window-level catches the keypress regardless
      // of where focus happens to be. Registered via _addGlobalListeners
      // so the element lifecycle can detach/re-attach it.
      this._onPackPreviewKeydown = (e) => {
        if (!this._packPreview) return;
        if (e.key === 'Escape') this._closePackPreview();
        else if (e.key === 'ArrowLeft') this._packPreviewStep(-1);
        else if (e.key === 'ArrowRight') this._packPreviewStep(1);
      };
    }

    _openPackPreview(pack, index, skipPushState = false) {
      const images = pack.images || [];
      if (!images.length) return;
      this._packPreview = { pack, index };
      this.shadowRoot.getElementById('pack-preview-overlay').style.display = 'flex';
      this._renderPackPreview();
      if (!skipPushState) {
        this._pushState();
      }
    }

    _closePackPreview(skipPushState = false) {
      this.shadowRoot.getElementById('pack-preview-overlay').style.display = 'none';
      this._packPreview = null;
      if (!skipPushState) {
        this._pushState();
      }
    }

    _packPreviewStep(delta) {
      if (!this._packPreview) return;
      const { pack, index } = this._packPreview;
      const total = pack.images.length;
      this._packPreview.index = (index + delta + total) % total;
      this._renderPackPreview();
      this._pushState(true); // replace state to avoid polluting back history
    }

    _renderPackPreview() {
      if (!this._packPreview) return;
      const { pack, index } = this._packPreview;
      const image = pack.images[index];
      const root = this.shadowRoot;

      root.getElementById('pack-preview-title').textContent = pack.name;
      root.getElementById('pack-preview-counter').textContent = `${index + 1} / ${pack.images.length}`;
      root.getElementById('pack-preview-img').src = `${SCENE_PACK_RAW_BASE}/${image.path}`;
      root.getElementById('pack-preview-img').alt = image.title || pack.name;

      const captionParts = [image.title, image.source].filter(Boolean);
      root.getElementById('pack-preview-caption').textContent = captionParts.join(' · ');

      // Prev/next wrap around rather than disabling at the ends -- a pack's
      // image list is a loop to browse, not a bounded sequence.
      const nav = pack.images.length > 1;
      root.getElementById('pack-preview-prev').style.display = nav ? '' : 'none';
      root.getElementById('pack-preview-next').style.display = nav ? '' : 'none';
    }

    async _editorSendToCanvas() {
      const st = this._editorState;
      const select = this.shadowRoot.getElementById('editor-frame-select');
      const entityId = select && select.value;
      if (!entityId) {
        this._editorShowFb('err', 'No frame selected yet.');
        return;
      }

      const btn = this.shadowRoot.getElementById('editor-send');
      const prevText = btn.textContent;
      btn.disabled = true;
      btn.textContent = '⏳ Sending…';

      try {
        await this._editorSaveCrop();
        const form = new FormData();
        const edFrame = (this._frames || []).find((f) => f.entityId === entityId);
        if (edFrame && edFrame.entryId) form.append('entry_id', edFrame.entryId);
        if (entityId) form.append('entity_id', entityId);
        form.append('image_id', st.image.image_id);
        if (this._packerOverride) form.append('packer', this._packerOverride);
        const resp = await fetch('/api/digital_frames/library/send', {
          method: 'POST', headers: this._authHeaders(), body: form,
        });
        const result = await resp.json().catch(() => ({}));
        if (result.queued) {
          // Frame hasn't actually received the image yet -- don't
          // optimistically update lastImageId, only for immediate sends.
          this._editorShowFb('ok', '⏳ Frame is asleep — image queued, will send when it wakes.');
          setTimeout(() => this._closeEditor(), 1800);
        } else if (!resp.ok || !result.success) {
          throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
        } else {
          const sentFrame = this._frames.find(f => f.entityId === entityId);
          if (sentFrame) {
            sentFrame.lastImageId = st.image.image_id;
            this._renderFrames();
          }
          this._editorShowFb('ok', result.packer ? `✓ Sent! (packer: ${result.packer})` : '✓ Sent!');
          setTimeout(() => this._closeEditor(), 1200);
        }
      } catch (err) {
        this._editorShowFb('err', `Failed: ${err.message}`);
      }

      btn.disabled = false;
      btn.textContent = prevText;
    }

    async _editorDeleteImage() {
      const st = this._editorState;
      if (!window.confirm(`Delete "${st.image.filename}" from the library? This can't be undone.`)) return;
      await this._deleteFromLibrary(st.image.image_id);
      this._closeEditor();
    }

    _editorShowFb(type, msg) {
      const fb = this.shadowRoot.getElementById('editor-fb');
      fb.className = `feedback ${type}`;
      fb.textContent = msg;
      fb.style.display = 'block';
      setTimeout(() => { fb.style.display = 'none'; }, 5000);
    }

    // -----------------------------------------------------------------------
    // Scheduled events -- the shared schedule dialog (opened pre-filled from
    // the wall's Schedule… button and the per-tile picker, or bare from the
    // calendar popup) and the month-grid calendar behind the shelf's desk
    // calendar. All recurrence *rendering* here is client-side convenience;
    // the backend owns the actual firing (schedules.py).
    // -----------------------------------------------------------------------

    _wireScheduleUI() {
      const $ = (id) => this.shadowRoot.getElementById(id);

      // The desk calendar on the shelf shows today's real date on its leaf.
      const today = new Date();
      $('shelf-calendar-month').textContent = today.toLocaleString(undefined, { month: 'short' });
      $('shelf-calendar-day').textContent = String(today.getDate());
      $('schedule-calendar-btn').addEventListener('click', () => this._openScheduleCalendar());

      $('schedule-calendar-close').addEventListener('click', () => this._closeScheduleCalendar());
      $('schedule-calendar-overlay').addEventListener('click', (e) => {
        if (e.target.id === 'schedule-calendar-overlay') this._closeScheduleCalendar();
      });
      $('cal-prev').addEventListener('click', () => this._shiftCalMonth(-1));
      $('cal-next').addEventListener('click', () => this._shiftCalMonth(1));
      $('schedule-new-btn').addEventListener('click', () => this._openScheduleDialog({}));

      $('schedule-dialog-cancel').addEventListener('click', () => this._closeScheduleDialog());
      $('schedule-dialog-overlay').addEventListener('click', (e) => {
        if (e.target.id === 'schedule-dialog-overlay') this._closeScheduleDialog();
      });
      $('schedule-dialog-save').addEventListener('click', () => this._saveScheduleDialog());
      $('schedule-when-seg').querySelectorAll('button').forEach((btn) => {
        btn.addEventListener('click', () => this._setScheduleWhenMode(btn.dataset.mode));
      });
      $('schedule-action-seg').querySelectorAll('button').forEach((btn) => {
        btn.addEventListener('click', () => this._setScheduleActionKind(btn.dataset.kind));
      });
      $('schedule-repeat-freq').addEventListener('change', () => this._updateScheduleRepeatRows());
      $('schedule-action-album').addEventListener('change', () => this._loadScheduleDialogImages());

      // Weekday toggles, Monday-first to match the backend's weekday ints
      // (Mon=0) and the calendar grid below.
      $('schedule-repeat-days').innerHTML =
        ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
          .map((d, i) => `<button type="button" data-day="${i}">${d}</button>`).join('');
      $('schedule-repeat-days').querySelectorAll('button').forEach((btn) => {
        btn.addEventListener('click', () => btn.classList.toggle('active'));
      });
      $('schedule-repeat-dom').innerHTML =
        Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('');
    }

    async _loadSchedules() {
      try {
        const resp = await fetch('/api/digital_frames/schedules', { headers: this._authHeaders() });
        const result = await resp.json();
        this._schedules = result.schedules || [];
      } catch (err) {
        console.error('[fraimic-panel] schedules load failed:', err);
        this._schedules = [];
      }
    }

    // Local wall-clock ISO to the minute (what <input type="datetime-local">
    // produces). The "In…" mode uses this too, so a relative pick creates a
    // record byte-identical to the equivalent absolute one.
    _toLocalIsoMinutes(date) {
      const p = (n) => String(n).padStart(2, '0');
      return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`
        + `T${p(date.getHours())}:${p(date.getMinutes())}`;
    }

    _dateKey(date) {
      const p = (n) => String(n).padStart(2, '0');
      return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
    }

    // ---- Entry points -----------------------------------------------------

    // Dashboard "Schedule…": schedules reference a scene_id, so unsaved
    // staged picks (or "Create New…") must become a saved scene first.
    async _scheduleFromWall() {
      const hasPending = Object.keys(this._wallPendingMappings).length > 0;
      if (!this._wallActiveSceneId || hasPending) {
        if (!window.confirm(
          'A scheduled send needs a saved scene. Save what’s on the wall as a scene now?'
        )) return;
        await this._saveWallScene();
        // Save failed or was cancelled at the name prompt? Its own feedback
        // is already showing -- don't stack the dialog on top.
        if (!this._wallActiveSceneId || Object.keys(this._wallPendingMappings).length) return;
      }
      this._openScheduleDialog({
        action: { type: 'scene', scene_id: this._wallActiveSceneId },
      });
    }

    // Per-tile picker "Schedule…": the picker's current library selection to
    // this frame. (Staged upload files can't be scheduled -- button is
    // disabled for those, see _updateWallPickerSendButton.)
    _scheduleFromWallPicker() {
      const entryId = this._wallImagePickerEntryId;
      const imageId = entryId && this._wallEffectiveMapping(entryId);
      if (!entryId || !imageId || this._wallPickerSelectedFile) return;
      this._closeWallImagePicker();
      this._openScheduleDialog({
        action: { type: 'image', entry_id: entryId, image_id: imageId },
      });
    }

    // ---- The schedule dialog ----------------------------------------------

    // opts.action: pre-filled fixed action (from an entry point with
    // context). opts.editing: an existing schedule record to edit -- its
    // action is shown in the pickers (not fixed) so a broken/target_missing
    // event can be repaired.
    async _openScheduleDialog({ action = null, editing = null } = {}) {
      const $ = (id) => this.shadowRoot.getElementById(id);
      const initial = action || (editing && editing.action) || null;
      this._scheduleDialog = {
        fixedAction: action || null,
        editingId: editing ? editing.schedule_id : null,
        selectedImageId: initial && initial.type === 'image' ? initial.image_id : null,
      };

      $('schedule-dialog-fb').style.display = 'none';
      $('schedule-dialog-title').textContent = editing ? '🗓 Edit Scheduled Event' : '🗓 Schedule';
      $('schedule-dialog-save').textContent = editing ? 'Save' : '🗓 Schedule';

      // Name: keep the user's label when editing; otherwise suggest one
      // from the action so the common case is zero extra typing.
      let name = editing ? editing.name : '';
      if (!name && initial) {
        if (initial.type === 'scene') {
          const scene = this._scenes.find((s) => s.scene_id === initial.scene_id);
          name = scene ? scene.name : '';
        } else {
          const frame = this._frames.find((f) => f.entryId === initial.entry_id);
          name = frame ? `Photo to ${frame.title}` : '';
        }
      }
      $('schedule-name').value = name || '';

      $('schedule-action-summary-row').style.display = action ? '' : 'none';
      $('schedule-action-picker').style.display = action ? 'none' : '';
      if (action) {
        this._renderScheduleActionSummary(action);
      } else {
        const sceneSel = $('schedule-action-scene');
        sceneSel.innerHTML = this._scenes.length
          ? this._scenes.map((s) =>
              `<option value="${this._esc(s.scene_id)}">${this._esc(s.name)}</option>`).join('')
          : '<option value="">(no scenes saved yet)</option>';
        if (initial && initial.type === 'scene') sceneSel.value = initial.scene_id;

        const frameSel = $('schedule-action-frame');
        frameSel.innerHTML = this._frames.map((f) =>
          `<option value="${this._esc(f.entryId)}">${this._esc(f.title)}</option>`).join('');
        if (initial && initial.type === 'image') frameSel.value = initial.entry_id;

        if (!this._albums || !this._albums.length) await this._loadAlbums();
        $('schedule-action-album').innerHTML = '<option value="">All Photos</option>'
          + this._albums.map((a) =>
              `<option value="${this._esc(a.name)}">${this._esc(a.name)}</option>`).join('');
        $('schedule-action-images').innerHTML = '';
        this._setScheduleActionKind(initial && initial.type === 'image' ? 'image' : 'scene');
      }

      // When: prefill from the edited record, else default to "on a date,
      // one hour from now".
      const trig = editing && editing.trigger;
      $('schedule-repeat-days').querySelectorAll('button').forEach((b) => b.classList.remove('active'));
      if (trig && trig.type === 'recurring') {
        this._setScheduleWhenMode('repeat');
        $('schedule-repeat-freq').value = trig.freq;
        $('schedule-repeat-time').value = trig.time || '08:00';
        if (trig.freq === 'weekly') {
          $('schedule-repeat-days').querySelectorAll('button').forEach((b) => {
            b.classList.toggle('active', (trig.days || []).includes(parseInt(b.dataset.day, 10)));
          });
        }
        if (trig.freq === 'monthly') $('schedule-repeat-dom').value = String(trig.day_of_month || 1);
      } else {
        this._setScheduleWhenMode('date');
        $('schedule-repeat-freq').value = 'daily';
        $('schedule-repeat-time').value = '08:00';
      }
      this._updateScheduleRepeatRows();
      const onceAt = $('schedule-once-at');
      onceAt.min = this._toLocalIsoMinutes(new Date());
      onceAt.value = (trig && trig.type === 'once' && trig.at)
        ? trig.at.slice(0, 16)
        : this._toLocalIsoMinutes(new Date(Date.now() + 3600000));
      $('schedule-in-amount').value = '1';
      $('schedule-in-unit').value = 'hours';

      $('schedule-dialog-overlay').style.display = 'flex';
    }

    _closeScheduleDialog() {
      this.shadowRoot.getElementById('schedule-dialog-overlay').style.display = 'none';
      this._scheduleDialog = null;
    }

    _renderScheduleActionSummary(action) {
      const wrap = this.shadowRoot.getElementById('schedule-action-summary');
      if (action.type === 'scene') {
        const scene = this._scenes.find((s) => s.scene_id === action.scene_id);
        const count = scene ? Object.keys(scene.mappings || {}).length : 0;
        wrap.innerHTML = `<span>Scene <strong>${this._esc(scene ? scene.name : action.scene_id)}</strong>`
          + (count ? ` (${count} frame${count === 1 ? '' : 's'})` : '') + `</span>`;
      } else {
        const frame = this._frames.find((f) => f.entryId === action.entry_id);
        wrap.innerHTML = `<div class="schedule-thumb">🖼</div>`
          + `<span>→ <strong>${this._esc(frame ? frame.title : 'frame')}</strong></span>`;
        this._loadThumbnail(action.image_id, wrap.querySelector('.schedule-thumb'));
      }
    }

    _setScheduleWhenMode(mode) {
      const $ = (id) => this.shadowRoot.getElementById(id);
      $('schedule-when-seg').querySelectorAll('button').forEach((b) => {
        b.classList.toggle('active', b.dataset.mode === mode);
      });
      $('schedule-when-date').style.display = mode === 'date' ? '' : 'none';
      $('schedule-when-in').style.display = mode === 'in' ? '' : 'none';
      $('schedule-when-repeat').style.display = mode === 'repeat' ? '' : 'none';
    }

    _setScheduleActionKind(kind) {
      const $ = (id) => this.shadowRoot.getElementById(id);
      $('schedule-action-seg').querySelectorAll('button').forEach((b) => {
        b.classList.toggle('active', b.dataset.kind === kind);
      });
      $('schedule-action-scene-row').style.display = kind === 'scene' ? '' : 'none';
      $('schedule-action-image-rows').style.display = kind === 'image' ? '' : 'none';
      if (kind === 'image' && !$('schedule-action-images').children.length) {
        this._loadScheduleDialogImages();
      }
    }

    _updateScheduleRepeatRows() {
      const freq = this.shadowRoot.getElementById('schedule-repeat-freq').value;
      this.shadowRoot.getElementById('schedule-repeat-days-row').style.display =
        freq === 'weekly' ? '' : 'none';
      this.shadowRoot.getElementById('schedule-repeat-dom-row').style.display =
        freq === 'monthly' ? '' : 'none';
    }

    async _loadScheduleDialogImages() {
      const state = this._scheduleDialog;
      if (!state) return;
      const grid = this.shadowRoot.getElementById('schedule-action-images');
      const album = this.shadowRoot.getElementById('schedule-action-album').value;
      grid.innerHTML = '<div class="modal-file-summary">Loading photos…</div>';
      const token = (this._scheduleImagesToken = (this._scheduleImagesToken || 0) + 1);

      let images = [];
      try {
        const url = album
          ? `/api/digital_frames/library/list?album=${encodeURIComponent(album)}`
          : '/api/digital_frames/library/list';
        const resp = await fetch(url, { headers: this._authHeaders() });
        const result = await resp.json();
        images = result.images || [];
      } catch (err) {
        console.warn('[fraimic-panel] library load for schedule dialog failed:', err);
      }
      if (token !== this._scheduleImagesToken || this._scheduleDialog !== state) return;

      if (!images.length) {
        grid.innerHTML = '<div class="modal-file-summary">No photos here yet.</div>';
        return;
      }
      grid.innerHTML = '';
      for (const image of images) {
        const cell = document.createElement('div');
        cell.className = 'image-picker-cell';
        cell.title = image.filename;
        cell.innerHTML = '<div class="image-picker-thumb">🖼</div>';
        this._loadThumbnail(image.image_id, cell.querySelector('.image-picker-thumb'));
        if (image.image_id === state.selectedImageId) cell.classList.add('selected');
        cell.addEventListener('click', () => {
          grid.querySelectorAll('.image-picker-cell.selected').forEach((c) => c.classList.remove('selected'));
          cell.classList.add('selected');
          state.selectedImageId = image.image_id;
        });
        grid.appendChild(cell);
      }
    }

    async _saveScheduleDialog() {
      const $ = (id) => this.shadowRoot.getElementById(id);
      const fb = $('schedule-dialog-fb');
      const state = this._scheduleDialog || {};
      try {
        const name = $('schedule-name').value.trim();
        if (!name) throw new Error('Give this event a name.');

        let action = state.fixedAction;
        if (!action) {
          const kind = $('schedule-action-seg').querySelector('button.active').dataset.kind;
          if (kind === 'scene') {
            const sceneId = $('schedule-action-scene').value;
            if (!sceneId) throw new Error('Pick a scene — save one on the Dashboard first.');
            action = { type: 'scene', scene_id: sceneId };
          } else {
            const entryId = $('schedule-action-frame').value;
            if (!entryId) throw new Error('Pick a frame.');
            if (!state.selectedImageId) throw new Error('Pick an image.');
            action = { type: 'image', entry_id: entryId, image_id: state.selectedImageId };
          }
        }

        const mode = $('schedule-when-seg').querySelector('button.active').dataset.mode;
        let trigger;
        if (mode === 'date') {
          const at = $('schedule-once-at').value;
          if (!at) throw new Error('Pick a date and time.');
          trigger = { type: 'once', at };
        } else if (mode === 'in') {
          // Pure sugar: computes now + duration client-side; the backend
          // only ever sees an absolute once record.
          const amount = parseInt($('schedule-in-amount').value, 10);
          if (!amount || amount < 1) throw new Error('How long from now?');
          const unitMs = { minutes: 60000, hours: 3600000, days: 86400000 }[$('schedule-in-unit').value];
          trigger = { type: 'once', at: this._toLocalIsoMinutes(new Date(Date.now() + amount * unitMs)) };
        } else {
          const freq = $('schedule-repeat-freq').value;
          trigger = { type: 'recurring', freq, time: $('schedule-repeat-time').value };
          if (freq === 'weekly') {
            const days = [...$('schedule-repeat-days').querySelectorAll('button.active')]
              .map((b) => parseInt(b.dataset.day, 10));
            if (!days.length) throw new Error('Pick at least one weekday.');
            trigger.days = days;
          } else if (freq === 'monthly') {
            trigger.day_of_month = parseInt($('schedule-repeat-dom').value, 10);
          }
        }

        const url = state.editingId
          ? `/api/digital_frames/schedules/${state.editingId}`
          : '/api/digital_frames/schedules';
        const resp = await fetch(url, {
          method: 'POST',
          headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, action, trigger }),
        });
        const result = await resp.json().catch(() => ({}));
        if (!resp.ok || !result.success) {
          throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
        }

        this._closeScheduleDialog();
        await this._loadSchedules();
        if (this._calMonth) {
          // Dialog was opened from the calendar popup -- refresh it in place.
          this._renderScheduleCalendar();
          const calFb = $('schedule-calendar-fb');
          calFb.className = 'feedback ok';
          calFb.textContent = state.editingId ? `✓ Saved "${name}".` : `🗓 Scheduled "${name}".`;
          calFb.style.display = 'block';
          setTimeout(() => { calFb.style.display = 'none'; }, 4000);
        } else {
          const wallFb = $('wall-scene-fb');
          const next = (result.schedule && result.schedule.trigger && result.schedule.trigger.type === 'once')
            ? ` for ${result.schedule.trigger.at.replace('T', ' ')}` : '';
          wallFb.className = 'feedback ok';
          wallFb.textContent = `🗓 Scheduled "${name}"${next} — see the calendar on the bookshelf.`;
          wallFb.style.display = 'block';
          setTimeout(() => { wallFb.style.display = 'none'; }, 6000);
        }
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = err.message;
        fb.style.display = 'block';
      }
    }

    // ---- The calendar popup -----------------------------------------------

    async _openScheduleCalendar() {
      await this._loadSchedules();
      const now = new Date();
      this._calMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      this._calSelectedDay = this._dateKey(now);
      this.shadowRoot.getElementById('schedule-calendar-fb').style.display = 'none';
      this.shadowRoot.getElementById('schedule-calendar-overlay').style.display = 'flex';
      this._renderScheduleCalendar();
    }

    _closeScheduleCalendar() {
      this.shadowRoot.getElementById('schedule-calendar-overlay').style.display = 'none';
      this._calMonth = null;
      this._calSelectedDay = null;
    }

    _shiftCalMonth(delta) {
      if (!this._calMonth) return;
      this._calMonth = new Date(this._calMonth.getFullYear(), this._calMonth.getMonth() + delta, 1);
      this._renderScheduleCalendar();
    }

    // Every schedule that lands on this local calendar day: one-shots on
    // their `at` day (kept visible as muted history once completed),
    // recurring on each matching day.
    _schedulesOn(date) {
      const key = this._dateKey(date);
      const out = [];
      for (const s of this._schedules) {
        const t = s.trigger || {};
        if (t.type === 'once') {
          if ((t.at || '').slice(0, 10) === key) out.push(s);
        } else if (t.freq === 'daily') {
          out.push(s);
        } else if (t.freq === 'weekly') {
          const weekday = (date.getDay() + 6) % 7; // JS Sun=0 → backend Mon=0
          if ((t.days || []).includes(weekday)) out.push(s);
        } else if (t.freq === 'monthly') {
          const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
          if (date.getDate() === Math.min(t.day_of_month || 1, lastDay)) out.push(s);
        }
      }
      return out;
    }

    _scheduleChipClass(s) {
      if (s.status === 'target_missing') return 'broken';
      if (!s.enabled || s.status === 'completed') return 'muted';
      return '';
    }

    _renderScheduleCalendar() {
      const $ = (id) => this.shadowRoot.getElementById(id);
      const first = this._calMonth;
      if (!first) return;
      $('cal-title').textContent = first.toLocaleString(undefined, { month: 'long', year: 'numeric' });

      const grid = $('cal-grid');
      const todayKey = this._dateKey(new Date());
      // Monday-first grid; 6 rows always, so month-nav never reflows.
      const startOffset = (first.getDay() + 6) % 7;
      let html = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
        .map((d) => `<div class="cal-dow">${d}</div>`).join('');
      for (let i = 0; i < 42; i++) {
        const day = new Date(first.getFullYear(), first.getMonth(), 1 - startOffset + i);
        const key = this._dateKey(day);
        const events = this._schedulesOn(day);
        const classes = ['cal-day'];
        if (day.getMonth() !== first.getMonth()) classes.push('other-month');
        if (key === todayKey) classes.push('today');
        if (key === this._calSelectedDay) classes.push('selected');
        const chips = events.slice(0, 2).map((s) =>
          `<span class="cal-chip ${this._scheduleChipClass(s)}">${this._esc(s.name)}</span>`).join('')
          + (events.length > 2 ? `<span class="cal-chip muted">+${events.length - 2} more</span>` : '');
        html += `<button class="${classes.join(' ')}" data-date="${key}">`
          + `<span class="cal-day-num">${day.getDate()}</span>${chips}</button>`;
      }
      grid.innerHTML = html;
      grid.querySelectorAll('.cal-day').forEach((cell) => {
        cell.addEventListener('click', () => {
          this._calSelectedDay = cell.dataset.date;
          this._renderScheduleCalendar();
        });
      });
      this._renderScheduleDayList();
    }

    _scheduleTargetDescription(s) {
      if (s.action.type === 'scene') {
        const scene = this._scenes.find((sc) => sc.scene_id === s.action.scene_id);
        return scene ? `Scene "${scene.name}"` : 'Scene (deleted)';
      }
      const frame = this._frames.find((f) => f.entryId === s.action.entry_id);
      return `Photo → ${frame ? frame.title : 'removed frame'}`;
    }

    _scheduleWhenDescription(s) {
      const t = s.trigger || {};
      if (t.type === 'once') return (t.at || '').slice(11, 16);
      const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
      if (t.freq === 'daily') return `${t.time} daily`;
      if (t.freq === 'weekly') return `${t.time} every ${(t.days || []).map((d) => names[d]).join(', ')}`;
      return `${t.time} on day ${t.day_of_month} monthly`;
    }

    _renderScheduleDayList() {
      const wrap = this.shadowRoot.getElementById('cal-day-list');
      if (!this._calSelectedDay) { wrap.innerHTML = ''; return; }
      const [y, m, d] = this._calSelectedDay.split('-').map(Number);
      const date = new Date(y, m - 1, d);
      const events = this._schedulesOn(date);
      const title = date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

      wrap.innerHTML = '';
      wrap.appendChild(this._buildSectionHeader(title));
      if (!events.length) {
        const empty = document.createElement('div');
        empty.className = 'modal-file-summary';
        empty.textContent = 'Nothing scheduled this day.';
        wrap.appendChild(empty);
        return;
      }
      for (const s of events) {
        const el = document.createElement('div');
        el.className = 'cal-event' + (this._scheduleChipClass(s) === 'muted' ? ' muted' : '');
        const notes = [];
        if (s.status === 'target_missing') notes.push('⚠ Its target was deleted — edit to repair, or delete.');
        if (s.status === 'completed') notes.push(s.fired_late
          ? '✓ Sent (late — Home Assistant was off at the scheduled time)'
          : '✓ Sent');
        el.innerHTML = `
          <div class="schedule-thumb">${s.action.type === 'scene' ? '🎬' : '🖼'}</div>
          <div class="cal-event-main">
            <div class="cal-event-name">${this._esc(s.name)}</div>
            <div class="cal-event-detail">${this._esc(this._scheduleWhenDescription(s))} — ${this._esc(this._scheduleTargetDescription(s))}</div>
            ${notes.map((n) => `<div class="cal-event-note">${this._esc(n)}</div>`).join('')}
          </div>
          <div class="cal-event-actions">
            <input type="checkbox" class="cal-event-enabled" title="Enabled" ${s.enabled ? 'checked' : ''}>
            <button class="cal-event-edit" title="Edit">✎</button>
            <button class="cal-event-delete" title="Delete">🗑</button>
          </div>`;
        if (s.action.type === 'image') {
          this._loadThumbnail(s.action.image_id, el.querySelector('.schedule-thumb'));
        }
        el.querySelector('.cal-event-enabled').addEventListener('change', (e) => {
          this._setScheduleEnabled(s, e.target.checked);
        });
        el.querySelector('.cal-event-edit').addEventListener('click', () => {
          this._openScheduleDialog({ editing: s });
        });
        el.querySelector('.cal-event-delete').addEventListener('click', () => {
          this._deleteSchedule(s);
        });
        wrap.appendChild(el);
      }
    }

    async _setScheduleEnabled(schedule, enabled) {
      const fb = this.shadowRoot.getElementById('schedule-calendar-fb');
      try {
        const resp = await fetch(`/api/digital_frames/schedules/${schedule.schedule_id}`, {
          method: 'POST',
          headers: { ...this._authHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled }),
        });
        const result = await resp.json().catch(() => ({}));
        if (!resp.ok || !result.success) {
          throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
        }
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Couldn't update "${schedule.name}": ${err.message}`;
        fb.style.display = 'block';
      }
      await this._loadSchedules();
      if (typeof this._renderActiveSchedulesSection === 'function') this._renderActiveSchedulesSection();
      this._renderScheduleCalendar();
    }

    async _deleteSchedule(schedule) {
      if (!window.confirm(`Delete the scheduled event "${schedule.name}"?`)) return;
      const fb = this.shadowRoot.getElementById('schedule-calendar-fb');
      try {
        const resp = await fetch(`/api/digital_frames/schedules/${schedule.schedule_id}`, {
          method: 'DELETE', headers: this._authHeaders(),
        });
        const result = await resp.json().catch(() => ({}));
        if (!resp.ok || !result.success) {
          throw new Error(result.message || resp.statusText || `HTTP ${resp.status}`);
        }
      } catch (err) {
        fb.className = 'feedback err';
        fb.textContent = `Couldn't delete "${schedule.name}": ${err.message}`;
        fb.style.display = 'block';
      }
      await this._loadSchedules();
      if (typeof this._renderActiveSchedulesSection === 'function') this._renderActiveSchedulesSection();
      this._renderScheduleCalendar();
    }

    // -----------------------------------------------------------------------
    // Utility
    // -----------------------------------------------------------------------

    _authHeaders() {
      let token;
      try { token = this._hass.auth.data.access_token; } catch (_) {}
      return token ? { Authorization: `Bearer ${token}` } : {};
    }

    _sid(entityId) {
      // Safe CSS/DOM ID segment from an entity_id.
      return (entityId || '').replace(/[^a-z0-9]/gi, '_');
    }

    _esc(str) {
      // Also escapes quotes -- callers embed this inside attribute values
      // (e.g. value="${this._esc(name)}") for user-supplied album names.
      return (str || '')
        .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
        .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
    }

    // Escapes like _esc, then turns **word** into <strong>word</strong> --
    // just enough markup for add-on config help text (e.g. "click your
    // calendar's **Settings**") without letting a pack manifest inject
    // arbitrary HTML.
    _escHelp(str) {
      return this._esc(str).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    }

    // -----------------------------------------------------------------------
    // Shared section-header helpers -- used to split Library/Frames/Scenes
    // grids into labeled groups (user vs. add-on content) without an extra
    // drill-in click. Both are full-width items inside a CSS grid (see
    // .section-header / .section-empty, which span all columns).
    // -----------------------------------------------------------------------

    _buildSectionHeader(label) {
      const el = document.createElement('div');
      el.className = 'section-header';
      el.textContent = label;
      return el;
    }

    _buildSectionEmpty(icon, title, body) {
      const el = document.createElement('div');
      el.className = 'section-empty';
      el.innerHTML = `
        <div class="section-empty-icon">${icon}</div>
        <div class="section-empty-title">${this._esc(title)}</div>
        <div class="section-empty-body">${this._esc(body)}</div>
      `;
      return el;
    }
  }

  customElements.define('digital-frames-panel', DigitalFramesPanel);

  console.info(
    '%c FRAIMIC-PANEL %c v' + PANEL_VERSION + ' ',
    'background:#3b82f6;color:#fff;padding:2px 6px;border-radius:3px 0 0 3px;font-weight:600',
    'background:#1e293b;color:#fff;padding:2px 6px;border-radius:0 3px 3px 0',
  );
})();
