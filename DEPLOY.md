# AcroStudio Pro — GitHub Pages & Android App Guide

यह पूरा ऐप स्टैटिक है (**~33 MB**, कोई बिल्ड स्टेप नहीं)। इसे GitHub Pages पर फ्री होस्ट करके तुरंत वेबसाइट और Android ऐप दोनों की तरह इस्तेमाल किया जा सकता है।

---

## 1. GitHub Pages पर लाइव करें (बिना Git के भी संभव)

1. [github.com/new](https://github.com/new) पर जाएँ और एक **Public** रिपॉजिटरी बनाएँ (जैसे `acrostudio-pro`)।
2. रिपॉजिटरी में **Add file → Upload files** क्लिक करें और `d:\Antigravity\pdf-studio` के **अंदर की सभी फाइल्स और फोल्डर्स** अपलोड करके **Commit changes** दबाएँ:
   - `index.html`, `manifest.json`, `sw.js`, `.nojekyll`, `.gitignore`
   - `css/`, `js/`, `icons/`, `vendor/`, `.github/`
3. रिपॉजिटरी की **Settings → Pages** खोलें:
   - **Source:** `GitHub Actions` चुनें (या `Deploy from a branch` → `main` / `/ (root)`)।
4. 1–2 मिनट में आपका लाइव HTTPS लिंक तैयार हो जाएगा:
   ```
   https://<आपका-username>.github.io/acrostudio-pro/
   ```

*(वैकल्पिक — अगर बाद में Git CLI इंस्टॉल हो तो):*
```powershell
cd d:\Antigravity\pdf-studio
git init
git add .
git commit -m "Deploy AcroStudio Pro PWA"
git branch -M main
git remote add origin https://github.com/<username>/acrostudio-pro.git
git push -u origin main
```

---

## 2. Android फोन में ऐप की तरह इंस्टॉल करें (PWA)

1. अपने Android फोन पर Chrome में अपना लाइव GitHub Pages लिंक खोलें।
2. टॉप बार में **Install** बटन (या Chrome मेन्यू `⋮` → **Install app / Add to Home screen**) दबाएँ।
3. AcroStudio Pro आइकॉन के साथ होम स्क्रीन पर असली ऐप की तरह खुल जाएगा और **ऑफ़लाइन भी चलेगा** (English OCR समेत)!

---

## 3. असली `.APK` / Play Store `.AAB` बनाएँ (बिना Android Studio)

जब आपका GitHub Pages URL लाइव हो जाए:

1. [pwabuilder.com](https://www.pwabuilder.com) खोलें और अपना लाइव GitHub Pages URL पेस्ट करें।
2. यह आपके `manifest.json`, `sw.js` और `icons/` को अपने आप चेक कर लेगा।
3. **Package For Stores → Android → Generate Package** चुनें।
4. आपको सीधे डाउनलोड में साइन की हुई **`.apk`** (फोन में सीधे इंस्टॉल करने के लिए) और **`.aab`** (Google Play Store अपलोड के लिए) मिल जाएगी!
