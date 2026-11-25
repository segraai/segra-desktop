# Pairing Segra Mobile with your desktop

## One-time: create the release keystore

Store the keystore outside the repo:

```sh
mkdir -p ~/.segra
keytool -genkeypair -v -keystore ~/.segra/segra-mobile.jks \
  -alias segra-mobile -keyalg RSA -keysize 2048 -validity 10000
```

Back it up somewhere safe. If you lose it, existing installs of Segra Mobile can't be updated; you would have to uninstall and pair again.

Build a signed APK with:

```sh
export SEGRA_ANDROID_KEYSTORE=~/.segra/segra-mobile.jks
read -rs -p "Keystore password: " SEGRA_ANDROID_KEYSTORE_PASSWORD; echo; export SEGRA_ANDROID_KEYSTORE_PASSWORD
export SEGRA_ANDROID_KEY_ALIAS=segra-mobile
read -rs -p "Key password: " SEGRA_ANDROID_KEY_PASSWORD; echo; export SEGRA_ANDROID_KEY_PASSWORD
apps/mobile-android/scripts/release-apk.sh   # run from the repo root
```

## Desktop: pair a phone

1. Open Segra Desktop and go to Settings → Paired devices.
2. Tick the Wi-Fi address, the Tailscale (100.x) address, or both.
3. Turn on phone control.
4. Click Pair a phone.
5. In Segra Mobile, scan the QR code.
6. Check that the 6-digit code on the phone matches the one on the desktop, then click Confirm on the desktop.

## Linux firewall

The desktop listens on port 3137. Allow it on your local network:

```sh
sudo ufw allow 3137/tcp
```

With firewalld, use `sudo firewall-cmd --add-port=3137/tcp --permanent` and then `sudo firewall-cmd --reload`.

## Away from home

1. Install Tailscale on the phone and the desktop, signed in to the same tailnet.
2. The phone switches routes automatically; no change is needed on the phone.
3. If the phone can't find the desktop, open the menu in Segra Mobile, choose "Add desktop address", and enter the tailnet IP or MagicDNS name.

## Revoking a phone

- Go to Settings → Paired devices and click Revoke next to the phone.
- Turning phone control off closes the listener on the desktop.

## Limits

Tool approvals can only be answered on the desktop, not on the phone.
