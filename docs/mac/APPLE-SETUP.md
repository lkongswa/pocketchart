# Apple setup for the Mac version

What Apple needs before a Mac build can be **signed** (so it carries your name) and **notarized**
(Apple has scanned it, so it opens without a scary warning). You do every step that involves a
password, a payment or a key. Nothing in this file is secret, and no secret ever goes in the repo.

You need: the Apple Developer account (enrolled), and this Windows computer. No Mac is needed.

At the end you will have added **five secrets** to GitHub:

| Secret name | What it is |
|---|---|
| `MAC_CERT_P12_BASE64` | Your signing certificate and its key, as one long line of text |
| `MAC_CERT_PASSWORD` | The password you invent in step 4 |
| `APPLE_API_KEY_BASE64` | The notarization key file, as one long line of text |
| `APPLE_API_KEY_ID` | A short code Apple shows next to that key |
| `APPLE_API_ISSUER` | A long code Apple shows above the list of keys |

---

## Step 1. Wait for Apple's approval

After paying, Apple sends an email titled something like *"Welcome to the Apple Developer Program"*.
It usually takes a day or two. Until it arrives, the pages below will not show the options you need.

Then sign in at <https://developer.apple.com/account> and accept any agreement it shows at the top
of the page. Notarization is refused while an agreement is waiting.

## Step 2. Make a private folder for the key files

Make a folder that is **not** inside the PocketChart project folder (the project is public), for
example `C:\PocketChart-Apple-Keys`. Everything below is created in that folder.

Open **Git Bash** (Start menu, type "Git Bash") and go to it:

```
mkdir -p /c/PocketChart-Apple-Keys && cd /c/PocketChart-Apple-Keys
```

## Step 3. Create your signing key and a request for Apple

Still in Git Bash, run these two lines one at a time:

```
openssl genrsa -out pocketchart-mac.key 2048
```

```
openssl req -new -key pocketchart-mac.key -out pocketchart-mac.csr -subj "/CN=PocketChart/C=US"
```

`pocketchart-mac.key` is the secret half. It never leaves your computer. `pocketchart-mac.csr` is
the request you give Apple. (Apple ignores the name typed in it and uses your account's name.)

## Step 4. Get the certificate from Apple

1. Go to <https://developer.apple.com/account/resources/certificates/list>.
2. Click the blue **+** button.
3. Under *Software*, choose **Developer ID Application**. Click Continue.
   (If it is greyed out, the account is not approved yet, or you are not signed in as the account holder.)
4. If asked for a profile type, choose **G2 Sub-CA**. Click Continue.
5. Click **Choose File** and pick `pocketchart-mac.csr` from your folder. Click Continue.
6. Click **Download**. Move the downloaded `developerID_application.cer` into `C:\PocketChart-Apple-Keys`.

Back in Git Bash, turn it into the one file GitHub needs. Run these one at a time. The second one
asks you to **invent a password** and type it twice (nothing shows while you type). Save that
password in your password manager: it becomes the `MAC_CERT_PASSWORD` secret.

```
openssl x509 -inform DER -in developerID_application.cer -out pocketchart-mac.pem
```

```
openssl pkcs12 -export -inkey pocketchart-mac.key -in pocketchart-mac.pem -out pocketchart-mac.p12 -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1
```

```
base64 -w 0 pocketchart-mac.p12 > MAC_CERT_P12_BASE64.txt
```

## Step 5. Create the notarization key

1. Go to <https://appstoreconnect.apple.com/access/integrations/api>.
2. The first time, click **Request Access** and accept.
3. Under **Team Keys**, click **+** (Generate API Key).
4. Name: `PocketChart notarization`. Access: **Developer**. Click Generate.
5. Click **Download** next to the new key. **Apple lets you download it only once.** It is a file
   named like `AuthKey_AB12CD34EF.p8`. Move it into `C:\PocketChart-Apple-Keys`.
6. Note two things from that page:
   - **Key ID**: the short code in the key's row (it is also in the file name).
   - **Issuer ID**: the long code shown above the list of keys.

In Git Bash:

```
base64 -w 0 AuthKey_*.p8 > APPLE_API_KEY_BASE64.txt
```

## Step 6. Add the five secrets to GitHub

1. Go to <https://github.com/lkongswa/pocketchart/settings/secrets/actions>.
2. Click **New repository secret** five times, once for each row:

| Name (type exactly) | Value |
|---|---|
| `MAC_CERT_P12_BASE64` | Open `MAC_CERT_P12_BASE64.txt` in Notepad, select all, copy, paste |
| `MAC_CERT_PASSWORD` | The password you invented in step 4 |
| `APPLE_API_KEY_BASE64` | Open `APPLE_API_KEY_BASE64.txt` in Notepad, select all, copy, paste |
| `APPLE_API_KEY_ID` | The Key ID from step 5 |
| `APPLE_API_ISSUER` | The Issuer ID from step 5 |

## Step 7. Tell Claude

Say "the Apple secrets are in". The next Mac build then signs and notarizes by itself, and the
build page says **Signed + notarized build**. It also checks that Apple's own tools accept the app.

## Step 8. Keep these safe

- Put `pocketchart-mac.key`, `pocketchart-mac.p12`, its password and the `.p8` file in your password
  manager (as attachments), or on an encrypted drive.
- Delete the two `...BASE64.txt` files once the secrets are saved in GitHub.
- Never email these files, and never put them in the PocketChart project folder.

## Good to know

- **The name people see** when they install is the name on your Apple Developer account.
- **The certificate lasts five years.** The membership renews yearly ($99). If the membership
  lapses, copies people already have keep working, but no new Mac version can be released.
- **If the key is ever lost or leaked:** revoke the certificate on the same Apple page, then repeat
  steps 3, 4 and 6. Users are not affected by a replacement.
