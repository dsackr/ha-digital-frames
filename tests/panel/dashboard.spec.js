// Coverage for the consolidated dashboard: Dashboard is the default tab and
// hosts the wall canvas (alongside Add-ons and Daily Content, both always
// visible), the header's Manage Library and Settings modals, tile footers
// (name + live status), send-on-pick, and the per-tile "Upload a photo" raw-
// send path.

const { test, expect } = require('@playwright/test');
const { createMockServer } = require('./fixtures/mock-server');
const { gotoPanel, clickTile, pickImageInWallPicker } = require('./fixtures/panel-page');

const FRAMES = [
  { entry_id: 'entry_1', title: 'Living Room Frame', width: 1200, height: 1600, orientation: 'auto', last_image_id: 'image_2' },
  { entry_id: 'entry_2', title: 'Office Frame', width: 1200, height: 1600, orientation: 'auto', last_image_id: 'image_1' },
];
const IMAGES = [
  { image_id: 'image_1', filename: 'one.png', albums: [] },
  { image_id: 'image_2', filename: 'two.png', albums: [] },
];
const SCENES = [
  { scene_id: 'scene_1', name: 'Test Scene', mappings: { entry_1: 'image_1' } },
];

test.describe('Consolidated dashboard', () => {
  let mockServer;
  let baseUrl;

  test.beforeEach(async ({ page }) => {
    mockServer = createMockServer({ frames: FRAMES, images: IMAGES, scenes: SCENES });
    baseUrl = await mockServer.start();
    await gotoPanel(page, baseUrl, { frames: FRAMES });
  });

  test.afterEach(async () => {
    await mockServer.stop();
  });

  test('Walls is the default content tab, alongside Gallery and Expansion Pack tabs', async ({ page }) => {
    const state = await page.evaluate(() => {
      const root = document.getElementById('panel').shadowRoot;
      const widgetsBtn = root.querySelector('.tab-btn[data-tab="widgets"]');
      return {
        tabs: [...root.querySelectorAll('.tab-btn')].map((b) => b.dataset.tab),
        activeContent: root.getElementById('tab-walls').classList.contains('active'),
        headerButtons: ['frame-add-btn', 'library-open-btn', 'settings-open-btn']
          .map((id) => !!root.getElementById(id)),
        widgetsTabHidden: widgetsBtn.style.display === 'none',
      };
    });
    expect(state.tabs).toEqual(['walls', 'my_gallery', 'art_gallery', 'widgets', 'expansion_packs']);
    expect(state.activeContent).toBe(true);
    expect(state.headerButtons).toEqual([true, true, true]);
    expect(state.widgetsTabHidden).toBe(false);
  });

  test('tiles carry a footer with the frame name and live status', async ({ page }) => {
    await page.waitForFunction(() => {
      const root = document.getElementById('panel').shadowRoot;
      const status = root.querySelector('.wall-tile [data-status-entity]');
      return status && status.textContent.length > 0;
    }, { timeout: 5000 });

    const footer = await page.evaluate(() => {
      const root = document.getElementById('panel').shadowRoot;
      const tile = root.querySelector('.wall-tile');
      return {
        name: tile.querySelector('.wall-tile-name').textContent,
        status: tile.querySelector('.wall-tile-status').textContent,
        hasHoverOverlay: !!tile.querySelector('.wall-tile-hover-overlay'),
      };
    });
    expect(footer.name).toBe('Living Room Frame');
    expect(footer.status).toContain('🔋90%');   // battery from the mock hass state
    expect(footer.hasHoverOverlay).toBe(true);
  });

  test('Manage Library switches to My Gallery tab and the upload sub-modal opens above it', async ({ page }) => {
    await page.evaluate(() => {
      document.getElementById('panel').shadowRoot.getElementById('library-open-btn').click();
    });
    const activeTab = await page.evaluate(() => {
      return document.getElementById('panel')._activeTab;
    });
    expect(activeTab).toBe('my_gallery');

    await page.evaluate(() => {
      document.getElementById('panel').shadowRoot.getElementById('lib-upload-btn').click();
    });
    const stacking = await page.evaluate(() => {
      const root = document.getElementById('panel').shadowRoot;
      const upload = root.getElementById('upload-modal-overlay');
      return {
        uploadOpen: upload.style.display === 'flex',
      };
    });
    expect(stacking.uploadOpen).toBe(true);
  });

  test('Settings opens with the current backend selected', async ({ page }) => {
    await page.evaluate(() => {
      document.getElementById('panel').shadowRoot.getElementById('settings-open-btn').click();
    });
    const state = await page.evaluate(() => {
      const root = document.getElementById('panel').shadowRoot;
      return {
        open: root.getElementById('settings-modal-overlay').style.display === 'flex',
        backend: root.getElementById('backend-select').value,
        configText: root.getElementById('backend-config').textContent,
      };
    });
    expect(state.open).toBe(true);
    expect(state.backend).toBe('local');
    expect(state.configText).toContain('local storage');
  });

  test('viewing shows on-deck badge when a frame has a queued send', async ({ page }) => {
    await mockServer.stop();
    const deckFrames = [
      {
        ...FRAMES[0],
        last_image_id: 'image_2',
        queued: true,
        queued_image_id: 'image_2',
        queued_at: 1700000000,
      },
      FRAMES[1],
    ];
    mockServer = createMockServer({ frames: deckFrames, images: IMAGES, scenes: SCENES });
    baseUrl = await mockServer.start();
    await gotoPanel(page, baseUrl, { frames: deckFrames });

    const tiles = await page.evaluate(() => {
      const root = document.getElementById('panel').shadowRoot;
      const out = {};
      for (const tile of root.querySelectorAll('.wall-tile')) {
        const badge = tile.querySelector('.wall-tile-badge');
        out[tile.dataset.entryId] = {
          kind: badge && badge.style.display !== 'none' ? badge.dataset.kind : null,
          text: badge && badge.style.display !== 'none' ? badge.textContent : null,
        };
      }
      return out;
    });
    expect(tiles.entry_1.kind).toBe('ondeck');
    expect(tiles.entry_1.text).toBe('on deck');
    expect(tiles.entry_2.kind).toBe('onframe');

    // Frame Information surfaces the waiting image name.
    await page.evaluate(() => {
      const panel = document.getElementById('panel');
      const frame = panel._frames.find((f) => f.entryId === 'entry_1');
      panel._openFrameSettingsMenu(frame);
    });
    const onDeck = await page.evaluate(() => {
      const root = document.getElementById('panel').shadowRoot;
      const row = root.getElementById('frame-info-on-deck-row');
      const val = root.getElementById('frame-info-on-deck');
      return {
        visible: row && row.style.display !== 'none',
        text: val ? val.textContent : '',
      };
    });
    expect(onDeck.visible).toBe(true);
    // Filename when library list is hydrated; otherwise the image_id.
    expect(onDeck.text).toMatch(/two\.png|image_2/);
    expect(onDeck.text).toContain('queued');
  });

  test('frame information shows the next scheduled wake and a conflict', async ({ page }) => {
    await mockServer.stop();
    const wakeFrames = [
      {
        ...FRAMES[0],
        next_wake: '2026-11-09T06:00:00-05:00',
        wake_schedule_conflict: null,
        wake_schedule_note: null,
      },
      {
        ...FRAMES[1],
        next_wake: null,
        wake_schedule_conflict: 'Fraimic stores at most four clock times.',
      },
    ];
    mockServer = createMockServer({ frames: wakeFrames, images: IMAGES, scenes: SCENES });
    baseUrl = await mockServer.start();
    await gotoPanel(page, baseUrl, { frames: wakeFrames });

    const readWake = () => page.evaluate(() => {
      const root = document.getElementById('panel').shadowRoot;
      const row = root.getElementById('frame-info-wake-row');
      const val = root.getElementById('frame-info-wake');
      return {
        visible: !!(row && row.style.display !== 'none'),
        text: val ? val.textContent : '',
      };
    });

    await page.evaluate(() => {
      const panel = document.getElementById('panel');
      const frame = panel._frames.find((f) => f.entryId === 'entry_1');
      panel._openFrameSettingsMenu(frame);
    });
    const shown = await readWake();
    expect(shown.visible).toBe(true);
    expect(shown.text.length).toBeGreaterThan(0);
    expect(shown.text).not.toContain('Fraimic stores');

    await page.evaluate(() => {
      const panel = document.getElementById('panel');
      const frame = panel._frames.find((f) => f.entryId === 'entry_2');
      panel._openFrameSettingsMenu(frame);
    });
    const conflict = await readWake();
    expect(conflict.visible).toBe(true);
    expect(conflict.text).toContain('four clock times');
  });

  test('viewing shows on-frame content; modeling blanks every unassigned tile', async ({ page }) => {
    const readTiles = () => page.evaluate(() => {
      const root = document.getElementById('panel').shadowRoot;
      const out = {};
      for (const tile of root.querySelectorAll('.wall-tile')) {
        const badge = tile.querySelector('.wall-tile-badge');
        const media = tile.querySelector('.wall-tile-media');
        out[tile.dataset.entryId] = {
          badge: badge && badge.style.display !== 'none' ? badge.dataset.kind : null,
          blank: !media.querySelector('img') && !media.querySelector('.thumb-img, canvas')
            && media.textContent.trim().length > 0,
        };
      }
      return out;
    });

    // VIEWING mode (nothing staged, no scene): every tile shows what's on
    // its physical frame, labeled.
    let tiles = await readTiles();
    expect(tiles.entry_1.badge).toBe('onframe');
    expect(tiles.entry_2.badge).toBe('onframe');

    // Selecting a scene enters MODELING mode: the mapped tile carries the
    // scene image ("scene" badge); the unmapped one goes BLANK -- blank
    // means Send to Frames will not touch it.
    await page.evaluate(() => {
      const root = document.getElementById('panel').shadowRoot;
      const sel = root.getElementById('wall-scene-select');
      sel.value = 'scene_1';
      sel.dispatchEvent(new Event('change'));
    });
    tiles = await readTiles();
    expect(tiles.entry_1.badge).toBe('scene');
    expect(tiles.entry_2.badge).toBe(null);
    expect(tiles.entry_2.blank).toBe(true);

    // A pick this session upgrades that tile's badge to "staged".
    await clickTile(page, 'entry_1');
    await pickImageInWallPicker(page, 'image_2');
    tiles = await readTiles();
    expect(tiles.entry_1.badge).toBe('staged');

    // Clear All empties the model: every tile blank, nothing sent.
    await page.evaluate(() => {
      document.getElementById('panel').shadowRoot.getElementById('wall-clear-all-btn').click();
    });
    tiles = await readTiles();
    expect(tiles.entry_1.badge).toBe(null);
    expect(tiles.entry_1.blank).toBe(true);
    expect(tiles.entry_2.blank).toBe(true);
    expect(await page.evaluate(() => document.getElementById('panel')._wallPendingMappings))
      .toEqual({ entry_1: '', entry_2: '' });
    expect(mockServer.sends).toEqual([]);
    expect(mockServer.rawSends).toEqual([]);
  });

  test('clicking an image stages it and closes the picker -- the Send button is the transmit moment', async ({ page }) => {
    await clickTile(page, 'entry_1');
    await page.waitForFunction(
      (id) => !!document.getElementById('panel').shadowRoot
        .querySelector(`#wall-image-picker-grid .image-picker-cell[data-image-id="${id}"]`),
      'image_1', { timeout: 5000 }
    );
    await page.evaluate(() => {
      const root = document.getElementById('panel').shadowRoot;
      [...root.querySelectorAll('#wall-image-picker-grid .image-picker-cell')]
        .find((c) => c.dataset.imageId === 'image_1').click();
    });

    // Staged (pending mapping) and dismissed, NOT sent.
    const staged = await page.evaluate(() => {
      const panel = document.getElementById('panel');
      const root = panel.shadowRoot;
      return {
        pending: panel._wallPendingMappings,
        pickerDisplay: root.getElementById('wall-image-picker-overlay').style.display,
      };
    });
    expect(staged.pending).toEqual({ entry_1: 'image_1' });
    expect(staged.pickerDisplay).toBe('none');
    expect(mockServer.sends).toEqual([]);

    // Reopening the picker shows the staged pick already selected, with
    // the Send button armed to transmit it.
    await clickTile(page, 'entry_1');
    await page.waitForFunction(
      () => document.getElementById('panel').shadowRoot
        .querySelectorAll('#wall-image-picker-grid .image-picker-cell.selected').length === 1
    );
    const reopened = await page.evaluate(() => {
      const btn = document.getElementById('panel').shadowRoot.getElementById('wall-picker-send-btn');
      return { sendEnabled: !btn.disabled, sendLabel: btn.textContent };
    });
    expect(reopened.sendEnabled).toBe(true);
    expect(reopened.sendLabel).toContain('Living Room Frame');
    expect(mockServer.sends).toEqual([]);

    // The deliberate click.
    await page.evaluate(() => {
      document.getElementById('panel').shadowRoot.getElementById('wall-picker-send-btn').click();
    });
    await expect.poll(() => mockServer.sends.map((s) => ({ entity_id: s.entity_id, image_id: s.image_id })))
      .toEqual([{ entity_id: 'sensor.entry_1_battery', image_id: 'image_1' }]);

    // Sending closed the picker.
    const pickerDisplay = await page.evaluate(
      () => document.getElementById('panel').shadowRoot.getElementById('wall-image-picker-overlay').style.display
    );
    expect(pickerDisplay).toBe('none');
  });

  test('an uploaded photo also stages first and sends only on the Send click', async ({ page }) => {
    await clickTile(page, 'entry_1');
    await page.waitForFunction(
      () => document.getElementById('panel').shadowRoot.getElementById('wall-image-picker-overlay').style.display === 'block'
    );

    const input = await page.evaluateHandle(
      () => document.getElementById('panel').shadowRoot.getElementById('wall-picker-upload-input')
    );
    await input.asElement().setInputFiles({
      name: 'photo.png',
      mimeType: 'image/png',
      buffer: Buffer.from('89504e470d0a1a0a', 'hex'),
    });

    // Staged, not sent; the Send button names the file.
    const staged = await page.evaluate(() => {
      const btn = document.getElementById('panel').shadowRoot.getElementById('wall-picker-send-btn');
      return { enabled: !btn.disabled, label: btn.textContent };
    });
    expect(staged.enabled).toBe(true);
    expect(staged.label).toContain('photo.png');
    expect(mockServer.rawSends).toEqual([]);

    await page.evaluate(() => {
      document.getElementById('panel').shadowRoot.getElementById('wall-picker-send-btn').click();
    });
    await expect.poll(() => mockServer.rawSends)
      .toEqual([{ entity_id: 'sensor.entry_1_battery', has_image: true }]);

    const pickerDisplay = await page.evaluate(
      () => document.getElementById('panel').shadowRoot.getElementById('wall-image-picker-overlay').style.display
    );
    expect(pickerDisplay).toBe('none');
  });

  test('Manage Library allows setting and displaying a voice name for a photo', async ({ page }) => {
    await mockServer.stop();
    const customMock = createMockServer({
      frames: FRAMES,
      images: IMAGES,
      scenes: SCENES,
      albums: [{ name: 'Images', count: 2, cover_image_id: 'image_1' }]
    });
    const customUrl = await customMock.start();
    try {
      await gotoPanel(page, customUrl, { frames: FRAMES });

      // 1. Open Library Modal
      await page.locator('#panel #library-open-btn').click();

      // 2. Open Default Album
      await page.locator('#panel .album-tile').filter({ hasText: 'Images' }).click();

      // 3. Click the 🗣 Voice Name button on the first card
      const firstImageId = IMAGES[0].image_id;
      const sid = firstImageId.replace(/[^a-z0-9]/gi, '_');
      await page.locator(`#panel button#lib-voice-${sid}`).click();

      // 4. Verify Voice Name picker modal is open and visible
      const modal = page.locator('#panel #voice-picker-overlay');
      await expect(modal).toBeVisible();

      // 5. Fill input and Save
      await page.locator('#panel #voice-picker-name').fill('my profile pic');
      await page.locator('#panel #voice-picker-save').click();

      // 6. Verify it is saved and shown on the card
      const voiceLabel = page.locator('#panel .lib-card .preview-voice');
      await expect(voiceLabel).toContainText('my profile pic');

      // 7. Open Crop Editor
      await page.locator(`#panel #thumb-${sid}`).click();

      // 8. Verify voice name badge is shown in Crop Editor title
      const editorTitle = page.locator('#panel #editor-title');
      await expect(editorTitle).toContainText('my profile pic');

      // 9. Click Voice Name in editor
      await page.locator('#panel #editor-voice-name').click();

      // 10. Clear voice name and Save
      await page.locator('#panel #voice-picker-name').fill('');
      await page.locator('#panel #voice-picker-save').click();

      // 11. Verify badge is gone from Editor title
      await expect(editorTitle).not.toContainText('my profile pic');

      // Close crop editor
      await page.locator('#panel #editor-cancel').click();

      // Verify it is gone from the card grid
      await expect(voiceLabel).toHaveCount(0);
    } finally {
      await customMock.stop();
    }
  });

  test('Manage Library allows setting and displaying tags for a photo', async ({ page }) => {
    await mockServer.stop();
    const customMock = createMockServer({
      frames: FRAMES,
      images: IMAGES,
      scenes: SCENES,
      albums: [{ name: 'Images', count: 2, cover_image_id: 'image_1' }]
    });
    const customUrl = await customMock.start();
    try {
      await gotoPanel(page, customUrl, { frames: FRAMES });

      // 1. Open Library Modal
      await page.locator('#panel #library-open-btn').click();

      // 2. Open Default Album
      await page.locator('#panel .album-tile').filter({ hasText: 'Images' }).click();

      // 3. Click the 🏷 Tags button on the first card
      const firstImageId = IMAGES[0].image_id;
      const sid = firstImageId.replace(/[^a-z0-9]/gi, '_');
      await page.locator(`#panel button#lib-tags-${sid}`).click();

      // 4. Verify Tags picker modal is open and visible
      const modal = page.locator('#panel #tags-picker-overlay');
      await expect(modal).toBeVisible();

      // 5. Fill input and Save
      await page.locator('#panel #tags-picker-input').fill('Alyssa, Kids');
      await page.locator('#panel #tags-picker-save').click();

      // 6. Verify tags are saved and shown on the card
      const tagsLabel = page.locator('#panel .lib-card .preview-tags');
      await expect(tagsLabel).toContainText('#Alyssa');
      await expect(tagsLabel).toContainText('#Kids');

      // 7. Open Crop Editor
      await page.locator(`#panel #thumb-${sid}`).click();

      // 8. Verify tags badge is shown in Crop Editor title
      const editorTitle = page.locator('#panel #editor-title');
      await expect(editorTitle).toContainText('#Alyssa');
      await expect(editorTitle).toContainText('#Kids');

      // 9. Click Tags button in editor
      await page.locator('#panel #editor-tags').click();

      // 10. Clear tags and Save
      await page.locator('#panel #tags-picker-input').fill('');
      await page.locator('#panel #tags-picker-save').click();

      // 11. Verify badge is gone from Editor title
      await expect(editorTitle).not.toContainText('#Alyssa');

      // Close crop editor
      await page.locator('#panel #editor-cancel').click();

      // Verify tags are gone from the card grid
      await expect(tagsLabel).toHaveCount(0);
    } finally {
      await customMock.stop();
    }
  });

  test('switching albums quickly renders the last-picked album, not a slower stale one', async ({ page }) => {
    // Regression: _openAlbum/_loadLibrary had no staleness guard, so two
    // concurrent album loads could resolve out of order -- a slow first
    // click's response landing after a fast second click used to leave
    // the title and grid mismatched (or showing the wrong album entirely).
    await mockServer.stop();
    const customImages = [
      { image_id: 'image_a', filename: 'from-album-a.png', albums: ['Album A'] },
      { image_id: 'image_b', filename: 'from-album-b.png', albums: ['Album B'] },
    ];
    const customMock = createMockServer({
      frames: FRAMES,
      images: customImages,
      scenes: [],
      albums: [
        { name: 'Album A', count: 1, cover_image_id: 'image_a' },
        { name: 'Album B', count: 1, cover_image_id: 'image_b' },
      ],
    });
    const customUrl = await customMock.start();
    try {
      await gotoPanel(page, customUrl, { frames: FRAMES });
      await page.locator('#panel #library-open-btn').click();

      // Album A's list request resolves slowly; Album B's resolves
      // immediately -- exactly the race: A clicked first, B clicked right
      // after, but A's response lands last. Matched by the `album` query
      // param rather than the full query string, since _loadLibrary also
      // sends a `sort` param whose position/value isn't this test's concern.
      await page.route('**/api/digital_frames/library/list?*', async (route) => {
        const reqUrl = new URL(route.request().url());
        if (reqUrl.searchParams.get('album') === 'Album A') {
          await new Promise((resolve) => setTimeout(resolve, 400));
        }
        await route.continue();
      });

      await page.locator('#panel .album-tile').filter({ hasText: 'Album A' }).click();
      await page.locator('#panel .album-tile').filter({ hasText: 'Album B' }).click();

      // Give Album A's delayed response time to land, if it were going to
      // wrongly clobber the view opened after it.
      await page.waitForTimeout(600);

      await expect(page.locator('#panel #lib-breadcrumb-title')).toContainText('Album B');
      const cards = page.locator('#panel .lib-card .preview-name');
      await expect(cards).toHaveCount(1);
      await expect(cards).toHaveText('from-album-b.png');
    } finally {
      await customMock.stop();
    }
  });

  test('crop editor stale fetch cannot swap the picture back after closing and reopening for a different image', async ({ page }) => {
    // Regression: _openEditor had no staleness guard, so closing the editor
    // and reopening it for a different image while the first image's fetch
    // was still in flight let that stale fetch's continuation overwrite the
    // current editor's blob URL and dimensions after the fact -- visibly
    // swapping the picture back to the wrong image while the save target
    // stayed the new one, corrupting which image a saved crop applied to.
    await mockServer.stop();
    const customImages = [
      { image_id: 'image_a', filename: 'first.png', albums: [] },
      { image_id: 'image_b', filename: 'second.png', albums: [] },
    ];
    const customMock = createMockServer({
      frames: FRAMES,
      images: customImages,
      scenes: [],
      albums: [{ name: 'Images', count: 2, cover_image_id: 'image_a' }],
    });
    const customUrl = await customMock.start();
    try {
      await gotoPanel(page, customUrl, { frames: FRAMES });
      await page.locator('#panel #library-open-btn').click();
      await page.locator('#panel .album-tile').filter({ hasText: 'Images' }).click();

      // image_a's full-size fetch (opened by the crop editor) resolves
      // slowly; image_b's resolves immediately.
      await page.route('**/api/digital_frames/library/image/image_a', async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 500));
        await route.continue();
      });

      await page.locator('#panel #thumb-image_a').click(); // opens editor for A, slow fetch starts
      await expect(page.locator('#panel #editor-title')).toContainText('first.png');
      await page.locator('#panel #editor-cancel').click(); // close before A's fetch resolves
      await page.locator('#panel #thumb-image_b').click(); // opens editor for B, fast fetch
      await expect(page.locator('#panel #editor-title')).toContainText('second.png');

      // Give image_a's delayed response time to land, if it were going to
      // wrongly overwrite the now-current editor state for image_b.
      await page.waitForTimeout(700);

      await expect(page.locator('#panel #editor-title')).toContainText('second.png');
      await expect(page.locator('#panel #editor-title')).not.toContainText('first.png');
    } finally {
      await customMock.stop();
    }
  });

  test('crop editor disables Save/Send until the image finishes loading', async ({ page }) => {
    // Regression: editor-save-crop/editor-send were never disabled during
    // the load window right after _openEditor opens, so clicking either
    // immediately could submit {width: 0, height: 0, crop_box: null}.
    await mockServer.stop();
    const customImages = [{ image_id: 'image_a', filename: 'first.png', albums: [] }];
    const customMock = createMockServer({
      frames: FRAMES,
      images: customImages,
      scenes: [],
      albums: [{ name: 'Images', count: 1, cover_image_id: 'image_a' }],
    });
    const customUrl = await customMock.start();
    try {
      await gotoPanel(page, customUrl, { frames: FRAMES });
      await page.locator('#panel #library-open-btn').click();
      await page.locator('#panel .album-tile').filter({ hasText: 'Images' }).click();

      await page.route('**/api/digital_frames/library/image/image_a', async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 400));
        await route.continue();
      });

      await page.locator('#panel #thumb-image_a').click();
      await expect(page.locator('#panel #editor-save-crop')).toBeDisabled();
      await expect(page.locator('#panel #editor-send')).toBeDisabled();

      // editor-send stays disabled afterward too in this fixture (it also
      // requires picking an actual physical frame, not the generic
      // orientation default -- unrelated to this fix), but editor-save-crop
      // only needs the image to have finished loading.
      await expect(page.locator('#panel #editor-save-crop')).toBeEnabled({ timeout: 5000 });
    } finally {
      await customMock.stop();
    }
  });
});

