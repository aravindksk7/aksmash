# Installing AKSmash on iPhone 15+ & iPad Without the Apple App Store ($0)

AKSmash is compiled on **cloud Apple Silicon** (GitHub Actions `macos-15` or Codemagic M2 Mac mini) instead of Docker/macOS on Windows, producing `AKSmash-unsigned.ipa` that you install directly onto your **2 club devices** (1× iPhone 15+ and 1× iPad).

---

## Step 1: Build `AKSmash-unsigned.ipa` in the Cloud

### Option A — GitHub Actions (Recommended, Free)
1. Push this repo to GitHub (public repo = unlimited free macOS minutes).
2. Open **Actions → Build AKSmash iOS IPA (Unsigned) → Run workflow**.
3. Wait ~3–4 minutes for the job to finish.
4. Download the artifact **`AKSmash-unsigned-ipa`** and unzip to get `AKSmash-unsigned.ipa`.

### Option B — Codemagic (250 Free M2 min/month for Private Repos)
1. Connect your GitHub repo to [Codemagic](https://codemagic.io/).
2. Select workflow **`AKSmash iOS Unsigned IPA (Club Sideload)`** from `codemagic.yaml`.
3. Click **Start new build** and download `AKSmash-unsigned.ipa`.

---

## Step 2: Install on Your Club iPhone 15+ & iPad From Windows

### Option A — SideStore (Best: Auto-Refreshes Over Wi-Fi Without PC!)
1. Install **iTunes** (direct Apple download, *not* Microsoft Store) and **iCloud** on Windows.
2. Follow [docs.sidestore.io](https://docs.sidestore.io/) to install SideStore on both the iPhone and iPad using `iloader` and a free Apple ID (you can use a dedicated club Apple ID).
3. On both devices, enable **Settings → Privacy & Security → Developer Mode** and reboot.
4. Copy `AKSmash-unsigned.ipa` to each device (iCloud Drive / USB / AirDrop-alternative) and open it inside **SideStore** to install.
5. SideStore refreshes the 7-day free certificate directly on the device over Wi-Fi (no PC needed after initial setup!).

### Option B — Sideloadly (Fastest Direct USB Install)
1. Install **iTunes** (non-Store version) and **Sideloadly** from [sideloadly.io](https://sideloadly.io/).
2. Plug in your **iPhone 15+** via USB, unlock, tap **Trust**.
3. Drag `AKSmash-unsigned.ipa` into Sideloadly, enter your Apple ID, and click **Start**.
4. Repeat for your **iPad**.
5. On both devices: **Settings → General → VPN & Device Management → Trust** your Apple ID, and enable **Developer Mode**.

> **Note:** Free Apple ID certificates last **7 days** (allow up to 3 sideloaded apps per device). A $99/yr Apple Developer account extends Ad-Hoc builds to 1 full year with zero refreshes.

---

## Step 3: Table-Side Club Setup (Zero Wi-Fi Needed)
For speed **and spin**, use **Net Camera** instead of steps 1-4: see [Net Camera](../README.md#net-camera-speed-and-spin). The steps below set up **Whole Table** mode.

1. **iPhone 15+ (Camera Sensor):** Mount on a tripod or net-post holder side-on ~1.8–2.2 m from the net, looking squarely across the 2.74 m table.
2. Open **AKSmash → iPhone Camera Sensor**.
3. Keep the phone in landscape, tap **Show Camera to Calibrate**, then tap **Place Left Edge**, **Place Net Top**, **Place Right Edge** to calibrate ITTF `2.74 m` scale.
4. Set **240 fps**, **1/2000 s shutter** (use `1/4000 s` under bright LEDs), **Spinsight Dotted** ball mode.
5. Tap **Start BLE Advertising** then **Start Capture (240 fps)**.
6. **iPad (Live Club Meter):** Open **AKSmash → iPad Live Club Meter**.
7. Tap **Scan for iPhone Camera → Connect AKSmash-Cam**. Accept the Bluetooth pairing request on both devices when you first use **Remote Start**, **Stop** or **Reset**.
8. Hit strokes with dotted 40 mm balls — Speed, Spin (rps + axis), and Power stream instantly over direct Bluetooth!
