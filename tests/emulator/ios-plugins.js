// Stands in for the iOS side of the app in a desktop browser, so the app runs its real native code
// path. Injected before the page loads with { role, strokes }; see scripts/emulate.mjs.
// Not emulated: AVFoundation, CoreBluetooth, iOS permission and pairing prompts, device performance.
window.installIosEmulator = ({ role, strokes: tableStrokes, net }) => {
  const strokes = [...tableStrokes, ...net.strokes];
  const listeners = []; // { id, plugin, event, callback }
  const emit = (plugin, event, data) => {
    for (const l of [...listeners]) if (l.plugin === plugin && l.event === event) l.callback(data);
  };

  // --- Camera: draws the table the recorded strokes were filmed at, and replays those strokes.
  const camera = { on: false, tracking: false, close: false, flicker: false, timer: 0 };
  const picture = document.createElement('canvas');
  picture.width = 960;
  picture.height = 540;
  const drawPicture = (ball) => {
    const g = picture.getContext('2d');
    if (camera.close) {
      // Looking down at the table beside the net, with a ball resting there until capture starts.
      g.fillStyle = '#1b5fa8';
      g.fillRect(0, 0, 960, 540);
      g.fillStyle = '#f4f6f8';
      g.fillRect(0, 60, 960, 14);
      g.fillRect(478, 74, 4, 466);
      const at = ball ?? (camera.tracking ? null : { xPx: net.setup.xPx * 3, yPx: net.setup.yPx * 3, radiusPx: net.setup.radiusPx * 3 });
      if (at) {
        g.beginPath();
        g.arc(at.xPx / 2, at.yPx / 2, at.radiusPx / 2, 0, 7);
        g.fill();
      }
      emit('AKSmashCamera', 'previewFrame', { jpegBase64: picture.toDataURL('image/jpeg', 0.7).split(',')[1] });
      return;
    }
    g.fillStyle = '#39424e';
    g.fillRect(0, 0, 960, 540);
    g.fillStyle = '#8a6b4d';
    g.fillRect(0, 440, 960, 100);
    g.fillStyle = '#1b5fa8';
    g.fillRect(77, 420, 806, 12);
    g.fillStyle = '#f4f6f8';
    g.fillRect(77, 418, 806, 3);
    g.fillRect(478, 375, 4, 43);
    g.fillStyle = '#222';
    g.fillRect(140, 432, 8, 85);
    g.fillRect(812, 432, 8, 85);
    if (ball) {
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc(ball.xPx / 2, ball.yPx / 2, ball.radiusPx / 2, 0, 7);
      g.fill();
    }
    emit('AKSmashCamera', 'previewFrame', { jpegBase64: picture.toDataURL('image/jpeg', 0.7).split(',')[1] });
  };
  const stopCamera = () => {
    clearInterval(camera.timer);
    camera.on = camera.tracking = false;
  };
  const hit = (index) => {
    if (!camera.on || !camera.tracking) return false;
    const { stroke } = strokes[index];
    emit('AKSmashCamera', 'captureStats', { measuredFps: 240, iso: 1600, tooDark: false, flickerDetected: camera.flicker });
    drawPicture(stroke.samples[Math.floor(stroke.samples.length / 2)]);
    emit('AKSmashCamera', 'sensorStatus', { trackingState: 'tracking' });
    setTimeout(() => {
      emit('AKSmashCamera', 'strokeDetected', structuredClone(stroke));
      emit('AKSmashCamera', 'sensorStatus', { trackingState: 'searching' });
    }, 150);
    return true;
  };

  // --- Bluetooth: one phone and one tablet, joined by a BroadcastChannel between the windows.
  const air = new BroadcastChannel('aksmash-emulated-air');
  const ble = { powered: true, advertising: false, scanning: false, wanted: false, linked: false, lastStatus: null };
  const state = (value, message) =>
    emit('AKSmashBluetooth', 'stateChange', {
      state: value,
      ...(value === 'connected' && { peerName: role === 'camera' ? 'AKSmash-iPad' : 'AKSmash-Cam' }),
      ...(message && { message }),
    });
  const send = (type, packetHex) => ble.powered && air.postMessage({ type, packetHex });
  const transmit = (type, packetHex) => {
    if (ble.linked) send(type, packetHex);
    return { sent: ble.linked };
  };
  const unlink = () => {
    const was = ble.linked;
    ble.linked = false;
    return was;
  };
  air.onmessage = ({ data: { type, packetHex } }) => {
    if (!ble.powered) return;
    if (role === 'camera') {
      if (type === 'find' && ble.advertising) send('here');
      if (type === 'connect' && ble.advertising) {
        ble.linked = true;
        state('connected');
        send('accepted');
        if (ble.lastStatus) send('status', ble.lastStatus);
      }
      if (type === 'gone' && unlink()) state(ble.advertising ? 'advertising' : 'idle');
      if (type === 'command' && ble.linked) emit('AKSmashBluetooth', 'commandReceived', { packetHex });
      return;
    }
    if (type === 'here') {
      if (ble.wanted) send('connect');
      else if (ble.scanning) {
        emit('AKSmashBluetooth', 'deviceFound', { id: 'emulated-iphone', name: 'AKSmash-Cam', rssi: -48, serviceUuid: '' });
      }
    }
    if (type === 'accepted') {
      ble.linked = true;
      state('connected');
    }
    if (type === 'gone' && unlink() && ble.wanted) state('connecting', 'Lost the camera. Reconnecting.');
    if (type === 'shot') emit('AKSmashBluetooth', 'shotReceived', { packetHex });
    if (type === 'status') emit('AKSmashBluetooth', 'statusReceived', { packetHex });
  };
  const toggleBluetooth = () => {
    if (ble.powered) {
      send('gone');
      ble.powered = false;
      unlink();
      state('error', 'Bluetooth is off. Turn it on to link the iPhone and iPad.');
    } else {
      ble.powered = true;
      if (ble.wanted) {
        state('connecting');
        send('find');
      } else if (ble.advertising) {
        state('advertising');
        send('here');
      }
    }
    return ble.powered;
  };

  const plugins = {
    AKSmashCamera: {
      getCapabilities: () => ({
        maxFps: 240,
        supportedResolutions: ['1920x1080 @ 240fps'],
        deviceModel: `Emulated ${role === 'camera' ? 'iPhone' : 'iPad'}`,
        hasManualShutter: true,
        isNative: true,
      }),
      startCapture: ({ fps, tracking, calibration }) => {
        stopCamera();
        camera.close = !!calibration.scaleFromBall;
        camera.on = true;
        camera.tracking = tracking;
        camera.timer = setInterval(() => drawPicture(), tracking ? 2000 : 300);
        setTimeout(drawPicture, 50);
        return { started: true, actualFps: fps };
      },
      stopCapture: () => {
        stopCamera();
        return { stopped: true };
      },
      updateSettings: ({ calibration }) => {
        camera.close = !!calibration.scaleFromBall;
      },
      setUpWithBall: async () => {
        await new Promise((done) => setTimeout(done, 400));
        const { xPx, yPx, radiusPx, pitchRad } = net.setup;
        const k = 1920 / 640;
        return { xPx: xPx * k, yPx: yPx * k, radiusPx: radiusPx * k, pitchRad, lensPosition: 0.6, dotsSeen: 5, frameWidth: 1920, frameHeight: 1080, focalLengthPx: 1440, lensSource: 'calibrated' };
      },
    },
    AKSmashBluetooth: {
      startAdvertising: () => {
        ble.advertising = true;
        state('advertising');
        send('here');
        return { advertising: true };
      },
      stopAdvertising: () => {
        ble.advertising = false;
        unlink();
        send('gone');
        state('idle');
      },
      startScanning: () => {
        ble.scanning = true;
        state('scanning');
        send('find');
        return { scanning: true };
      },
      stopScanning: () => {
        ble.scanning = false;
      },
      connect: () => {
        ble.scanning = false;
        ble.wanted = true;
        state('connecting');
        send('connect');
      },
      disconnect: () => {
        ble.wanted = false;
        unlink();
        send('gone');
        state('disconnected');
      },
      broadcastShot: ({ packetHex }) => transmit('shot', packetHex),
      broadcastStatus: ({ packetHex }) => {
        ble.lastStatus = packetHex;
        return transmit('status', packetHex);
      },
      sendCommand: ({ packetHex }) => transmit('command', packetHex),
    },
    Filesystem: {
      writeFile: ({ path, data }) => {
        window.iosEmulator.files[path] = data;
        return { uri: `file:///emulated/${path}` };
      },
    },
    Share: {
      share: ({ files }) => {
        window.iosEmulator.shared.push(...files);
        note(`Share sheet would open with ${files.map((f) => f.split('/').pop()).join(', ')}`);
        return {};
      },
    },
  };

  const toggleFlicker = () => {
    camera.flicker = !camera.flicker;
    if (camera.on) emit('AKSmashCamera', 'captureStats', { measuredFps: 240, iso: 1600, tooDark: false, flickerDetected: camera.flicker });
    return camera.flicker;
  };

  let nextId = 1;
  window.CapacitorCustomPlatform = { name: 'ios', plugins: {} };
  window.Capacitor = {
    PluginHeaders: Object.entries(plugins).map(([name, methods]) => ({
      name,
      methods: [
        { name: 'addListener' },
        { name: 'removeListener' },
        ...Object.keys(methods).map((m) => ({ name: m, rtype: 'promise' })),
      ],
    })),
    nativePromise: async (plugin, method, options) => plugins[plugin][method](structuredClone(options ?? {})),
    nativeCallback: async (plugin, method, options, callback) => {
      if (method === 'addListener') {
        const id = String(nextId++);
        listeners.push({ id, plugin, event: options.eventName, callback });
        return id;
      }
      const at = listeners.findIndex((l) => l.id === options.callbackId);
      if (at >= 0) listeners.splice(at, 1);
    },
  };
  window.iosEmulator = { hit, toggleBluetooth, toggleFlicker, files: {}, shared: [] };
  window.addEventListener('pagehide', () => send('gone'));

  // --- Control strip for what would happen outside the screen.
  let noteEl;
  const note = (text) => noteEl && (noteEl.textContent = text);
  window.addEventListener('DOMContentLoaded', () => {
    const bar = document.createElement('div');
    bar.id = 'ios-emulator-bar';
    bar.style.cssText =
      'position:fixed;inset:auto 0 0 0;z-index:9999;display:flex;flex-wrap:wrap;gap:6px;align-items:center;' +
      'padding:6px 10px;background:#facc15;color:#111;font:600 12px system-ui';
    const button = (label, onClick) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.style.cssText = 'padding:5px 9px;border-radius:6px;background:#111;color:#fff;cursor:pointer';
      b.onclick = () => onClick(b);
      bar.append(b);
    };
    bar.append('EMULATOR');
    if (role === 'camera') {
      strokes.forEach((s, i) =>
        button(`${i < tableStrokes.length ? 'Table' : 'Net'}: ${s.name} ${Math.round(s.speedKmh)} km/h ${s.spinRps} rps`, () =>
          note(hit(i) ? `Played ${s.name}` : 'Start capture first: the camera is not tracking.')
        )
      );
      button('Lights: steady', (b) => (b.textContent = `Lights: ${toggleFlicker() ? 'flickering' : 'steady'}`));
      button('Phone call', () => {
        emit('AKSmashCamera', 'captureState', {
          state: 'interrupted',
          message: 'The camera was interrupted by another app or a call. It resumes on its own.',
        });
        setTimeout(() => emit('AKSmashCamera', 'captureState', { state: 'running' }), 3000);
      });
    }
    button('Bluetooth: on', (b) => (b.textContent = `Bluetooth: ${toggleBluetooth() ? 'on' : 'off'}`));
    noteEl = document.createElement('span');
    bar.append(noteEl);
    document.body.append(bar);
    document.body.style.paddingBottom = '90px';
  });
};
