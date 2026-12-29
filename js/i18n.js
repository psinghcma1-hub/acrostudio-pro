/* AcroStudio Pro — Bilingual UI Translation Engine (English + हिन्दी) */
(function (global) {
  'use strict';

  const KEY = 'acrostudio_lang_v1';

  const DICT = {
    hi: {
      // Top bar
      'Open': 'खोलें',
      'New': 'नया',
      'Merge': 'मर्ज',
      'Merge PDFs': 'PDF मर्ज',
      'Combine': 'मर्ज',
      'Export': 'एक्सपोर्ट',
      'Save PDF': 'PDF सेव',
      'Install': 'इंस्टॉल',
      'Search Acrobat tools, actions...': 'टूल्स या एक्शन खोजें...',
      // Mode Tabs
      'Comment': 'कमेंट',
      'Edit PDF': 'एडिट PDF',
      'Fill & Sign': 'भरें व साइन',
      'Organize Pages': 'पेज व्यवस्थित',
      'Redact & Protect': 'रिडैक्ट व सुरक्षा',
      'Enhance & Tools': 'टूल्स व कन्वर्टर',
      'Find': 'खोजें',
      // Home Hero
      '100% Local & Private — Files never leave your browser': '100% लोकल और प्राइवेट — आपकी फाइल ब्राउज़र से बाहर नहीं जाती',
      'Open PDF File': 'PDF फाइल खोलें',
      'Try Sample Multi-Page PDF': 'डेमो PDF आज़माएँ',
      'Blank PDF': 'खाली PDF',
      'Quick Tools': 'त्वरित टूल्स',
      'More tools': 'और टूल्स',
      'Show all tools': 'सभी टूल्स दिखाएँ',
      'Show fewer tools': 'कम टूल्स दिखाएँ',
      'All': 'सभी',
      'Organize': 'व्यवस्थित',
      'Optimize': 'ऑप्टिमाइज़',
      'Convert': 'कन्वर्ट',
      'Edit': 'एडिट',
      'Security': 'सुरक्षा',
      'Cloud': 'क्लाउड',
      'Recent Sessions (Info Only)': 'हाल के सत्र',
      'Drop PDF, Word, Excel or images here — private, runs locally in your browser': 'PDF, Word, Excel या इमेज यहाँ ड्रॉप करें — 100% प्राइवेट, ब्राउज़र में चलता है',
      'Drop PDF, Word, Excel or images here to open': 'PDF, Word, Excel या इमेज यहाँ ड्रॉप करें',
      'Supports PDF, .docx, .xlsx, .csv, PNG, JPG & WebP — 100% private': 'PDF, .docx, .xlsx, .csv, PNG, JPG व WebP सपोर्ट — 100% सुरक्षित',
      // Quick Tool Cards
      'Edit PDF Text & Images': 'PDF टेक्स्ट व इमेज एडिट',
      'Merge PDFs': 'PDF मर्ज करें',
      'Merge / Combine PDFs': 'PDF मर्ज / जोड़ें',
      'Combine / Merge PDFs': 'PDF मर्ज / जोड़ें',
      'Split & Extract Pages': 'पेज विभाजित / निकालें',
      'Fill Forms & E-Sign': 'फॉर्म भरें व ई-साइन',
      'Permanent Redact': 'स्थायी रिडक्शन',
      'Images to PDF': 'इमेज से PDF',
      'Compress PDF': 'PDF कंप्रेस',
      'Watermark PDF': 'PDF वॉटरमार्क',
      'Compress & Watermark': 'कंप्रेस व वॉटरमार्क',
      'OCR Text Recognition': 'OCR टेक्स्ट पहचान',
      'Word, Excel, PPT & Image': 'Word, Excel, PPT व इमेज',
      'Word, Excel & Image Converter': 'Word, Excel व इमेज कन्वर्टर',
      'Word & Excel Converter': 'Word व Excel कन्वर्टर',
      'Repair PDF': 'PDF रिपेयर',
      'PDF to PowerPoint': 'PDF से PowerPoint',
      'HTML to PDF': 'HTML से PDF',
      'Camera Document Scanner': 'कैमरा डॉक्यूमेंट स्कैनर',
      'GST / Invoice Extractor': 'GST / इनवॉइस एक्सट्रैक्टर',
      'Accessibility & Preflight': 'एक्सेसिबिलिटी व प्रीफ़्लाइट',
      'Google AI PDF Assistant': 'Google AI PDF असिस्टेंट',
      'N-Up, Resize & Grayscale': 'N-Up, साइज़ व B&W',
      'Batch Process PDFs': 'बैच प्रोसेसिंग',
      'Compare Two PDFs': 'दो PDF की तुलना',
      'Templates & Deskew': 'टेम्पलेट्स व सीधा करें',
      // Sidebars / Status
      'Pages': 'पेज',
      'Bookmarks': 'बुकमार्क',
      'Annotations': 'एनोटेशन',
      'Find in Document': 'दस्तावेज़ में खोजें',
      'Properties': 'प्रॉपर्टीज़',
      'Local Processing': 'लोकल प्रोसेसिंग',
      'Fit Page': 'पूरा पेज',
      'Fit Width': 'पूरी चौड़ाई',
      // Common Tool Labels
      'Select': 'चुनें',
      'Hand': 'हैंड',
      'Highlight': 'हाइलाइट',
      'Underline': 'अंडरलाइन',
      'Strikeout': 'स्ट्राइकआउट',
      'Sticky Note': 'नोट',
      'Freehand Draw': 'ड्रॉ करें',
      'Eraser': 'इरेज़र',
      'Rectangle': 'आयत',
      'Ellipse': 'गोला',
      'Line': 'रेखा',
      'Arrow': 'तीर',
      'Stamp': 'स्टैम्प',
      'Edit PDF Text': 'टेक्स्ट बदलें',
      'Add Text Box': 'टेक्स्ट बॉक्स',
      'Add Image': 'इमेज जोड़ें',
      'Add Link': 'लिंक जोड़ें',
      'Crop Page': 'पेज क्रॉप',
      'Rotate Left': 'बाएँ घुमाएँ',
      'Rotate Right': 'दाएँ घुमाएँ',
      'Watermark': 'वॉटरमार्क',
      'Compress': 'कंप्रेस',
      'Split': 'स्प्लिट',
      'Convert': 'कन्वर्ट',
      'Batch': 'बैच',
      'Compare': 'तुलना',
      'Templates': 'टेम्पलेट',
    },
  };

  let currentLang = 'en';
  try { currentLang = localStorage.getItem(KEY) || 'en'; } catch {}

  const originalTextMap = new WeakMap();

  function translateTextNode(node, lang) {
    if (!originalTextMap.has(node)) {
      originalTextMap.set(node, node.nodeValue);
    }
    const orig = originalTextMap.get(node);
    const trimmed = orig.trim();
    if (!trimmed) return;
    if (lang === 'en') {
      node.nodeValue = orig;
      return;
    }
    const mapped = DICT[lang]?.[trimmed];
    if (mapped) {
      node.nodeValue = orig.replace(trimmed, mapped);
    }
  }

  function applyLang(lang = currentLang) {
    currentLang = lang === 'hi' ? 'hi' : 'en';
    try { localStorage.setItem(KEY, currentLang); } catch {}
    document.documentElement.lang = currentLang;

    // Walk text nodes in UI chrome (skip rendered PDF canvas & user inputs/textareas!)
    const roots = [
      document.querySelector('.topbar'),
      document.querySelector('.mode-bar'),
      document.querySelector('.sub-toolbar'),
      document.querySelector('#home-screen'),
      document.querySelector('#statusbar'),
      document.querySelector('#left-sidebar'),
      document.querySelector('#right-sidebar .inspector-header'),
    ].filter(Boolean);

    for (const root of roots) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const parent = node.parentElement;
        if (!parent || ['SCRIPT', 'STYLE', 'INPUT', 'TEXTAREA', 'SELECT', 'OPTION'].includes(parent.tagName)) continue;
        if (parent.closest('.doc-pill') || parent.closest('.recent-chip')) continue;
        translateTextNode(node, currentLang);
      }
    }

    const btn = document.getElementById('btn-lang-toggle');
    if (btn) {
      btn.querySelector('span').textContent = currentLang === 'hi' ? 'EN' : 'हिन्दी';
      btn.title = currentLang === 'hi' ? 'Switch to English' : 'हिन्दी में बदलें';
    }
  }

  function toggleLang() {
    applyLang(currentLang === 'en' ? 'hi' : 'en');
  }

  global.AcroI18n = {
    applyLang,
    toggleLang,
    getLang: () => currentLang,
    t: (en) => (currentLang === 'hi' && DICT.hi[en]) || en,
  };
})(window);
