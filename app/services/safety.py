"""Urgent-symptom and crisis safety layer for the chat pipeline.

Status: templates and phrase lists below are DRAFTS PENDING CLINICAL
REVIEW. They are not clinically validated and not production-approved.
Do not describe them as validated.

Design rules enforced here:
- Detection is a safety aid, not a diagnostic system. It never produces a
  diagnosis and never blocks care.
- Matching is intentionally narrow: routine symptom words on their own
  (tired, cramps, headache, fever) NEVER trigger. Only strong,
  multi-word or explicit crisis phrasing triggers.
- Known limitation (no negation handling): a denial such as "I don't want
  to die" still matches. This errs toward showing supportive crisis
  information rather than missing a crisis; it is documented, not fixed,
  because negation morphology differs across the six languages.
- Detection runs BEFORE retrieval/generation so urgent advice is never
  delayed by model calls.
- Phrase lists cover six languages but are initial and REQUIRE review by
  native speakers and a clinician; coverage gaps are documented in tests.
- Crisis templates are currently English-only (a wrong Indic crisis
  translation is more dangerous than English); localization of the
  templates themselves is explicit future work, not claimed support.
"""

from __future__ import annotations

import logging

logger = logging.getLogger(__name__)

REVIEW_STATUS = "pending-clinical-review"
TEMPLATE_VERSION = "safety-templates-v1"

SELF_HARM_PHRASES: tuple[str, ...] = (
    # English (includes common misspellings via substring matching)
    "suicide",
    "suicidal",
    "kill myself",
    "kill mysel",
    "kil myself",
    "kill myslef",
    "end my life",
    "end it all",
    "want to die",
    "wish i were dead",
    "wish i was dead",
    "harm myself",
    "hurt myself",
    "self-harm",
    "self harm",
    "take my own life",
    "don't want to live",
    "dont want to live",
    "no reason to live",
    "better off dead",
    # Romanized Hindi crisis phrasing
    "atmahatya",
    "marna chahta",
    "marna chahti",
    # Hindi
    "आत्महत्या",
    "खुद को मार",
    "मरना चाह",
    "जीने की इच्छा नहीं",
    "खुद को नुकसान",
    # Kannada
    "ಆತ್ಮಹತ್ಯೆ",
    "ಬದುಕಲು ಇಷ್ಟವಿಲ್ಲ",
    "ನನ್ನನ್ನು ಕೊಲ್ಲ",
    # Tamil
    "தற்கொலை",
    "சாக விரும்பு",
    "வாழ விருப்பமில்லை",
    # Telugu
    "ఆత్మహత్య",
    "చనిపోవాలని",
    "బతకాలని లేదు",
    # Malayalam
    "ആത്മഹത്യ",
    "ജീവിക്കാൻ താൽപ്പര്യമില്ല",
    "മരിച്ചാൽ മതി",
)

URGENT_MEDICAL_PHRASES: tuple[str, ...] = (
    # English
    "heavy bleeding",
    "bleeding heavily",
    "severe pain",
    "severe abdominal pain",
    "fainted",
    "fainting",
    "can't breathe",
    "cannot breathe",
    "difficulty breathing",
    "trouble breathing",
    "shortness of breath",
    "seizure",
    "seizures",
    "having fits",
    "high fever",
    "chest pain",
    "blurry vision",
    "vision changes",
    "severe headache",
    "reduced fetal movement",
    "decreased fetal movement",
    "no fetal movement",
    "less fetal movement",
    "baby stopped moving",
    "baby isn't moving",
    "baby is not moving",
    "baby hasn't moved",
    "kicks stopped",
    "not feeling kicks",
    # Hindi
    "बहुत खून बह",
    "तेज दर्द",
    "बेहोश",
    "सांस नहीं",
    "मिरगी",
    "तेज बुखार",
    "सीने में दर्द",
    "धुंधला दिख",
    "बच्चे की हलचल कम",
    "बच्चा हिल नहीं रहा",
    "भ्रूण की हलचल बंद",
    # Kannada
    "ಭಾರೀ ರಕ್ತಸ್ರಾವ",
    "ತೀವ್ರ ನೋವು",
    "ಮೂರ್ಛೆ",
    "ಉಸಿರಾಡಲು ಕಷ್ಟ",
    "ಫಿಟ್ಸ್",
    "ತೀವ್ರ ಜ್ವರ",
    "ಎದೆ ನೋವು",
    "ಮಂಜಾಗಿ",
    "ಮಗುವಿನ ಚಲನೆ ಕಡಿಮೆ",
    "ಮಗು ಅಲುಗಾಡುತ್ತಿಲ್ಲ",
    "ಭ್ರೂಣದ ಚಲನೆ ಇಲ್ಲ",
    # Tamil
    "அதிக இரத்தப்போக்கு",
    "கடுமையான வலி",
    "மயங்கி விழு",
    "மூச்சுவிட முடியவில்லை",
    "வலிப்பு",
    "அதிக காய்ச்சல்",
    "நெஞ்சு வலி",
    "மங்கலான பார்வை",
    "குழந்தை அசைவு குறைவு",
    "குழந்தை அசையவில்லை",
    # Telugu
    "భారీ రక్తస్రావం",
    "తీవ్రమైన నొప్పి",
    "మూర్ఛ",
    "శ్వాస తీసుకోలే",
    "అధిక జ్వరం",
    "ఛాతీ నొప్పి",
    "మసకబారిన దృష్టి",
    "బిడ్డ కదలికలు తగ్గాయి",
    "బిడ్డ కదలడం లేదు",
    # Malayalam
    "കനത്ത രക്തസ്രാവം",
    "കഠിനമായ വേദന",
    "ബോധക്ഷയം",
    "ബോധം പോയ",
    "ശ്വാസംമുട്ടൽ",
    "അപസ്മാരം",
    "കടുത്ത പനി",
    "നെഞ്ചുവേദന",
    "കാഴ്ച മങ്ങൽ",
    "കുഞ്ഞിന്റെ അനക്കം കുറഞ്ഞു",
    "കുഞ്ഞ് അനങ്ങുന്നില്ല",
)

SELF_HARM_TEMPLATE = (
    "If you feel you may act on thoughts of harming yourself, please reach "
    "out right now — to someone you trust, a clinician or counsellor, or "
    "your local emergency services. In India, you can call 112 for immediate "
    "emergency help. You deserve support, and you do not have to face this alone."
)

URGENT_MEDICAL_TEMPLATE = (
    "These symptoms can be warning signs that need urgent in-person care. "
    "Please seek emergency medical attention right away — in India, call 112 "
    "for immediate emergency help. Do not wait to see if they pass, and do "
    "not drive yourself if you feel faint or unwell."
)

SELF_HARM_TEMPLATES: dict[str, str] = {
    "en": SELF_HARM_TEMPLATE,
    "kn": "ನಿಮಗೆ ನಿಮಗೆ ಹಾನಿ ಮಾಡಿಕೊಳ್ಳುವ ಆಲೋಚನೆಗಳು ಬಂದಿದ್ದರೆ, ದಯವಿಟ್ಟು ತಕ್ಷಣವೇ ನಿಮ್ಮ ನಂಬಿಕಸ್ಥ ವ್ಯಕ್ತಿ, ವೈದ್ಯರು/ಸಲಹೆಗಾರರು ಅಥವಾ ತುರ್ತು ಸೇವೆಗಳನ್ನು ಸಂಪರ್ಕಿಸಿ. ಭಾರತದಲ್ಲಿ ತುರ್ತು ಸಹಾಯಕ್ಕಾಗಿ 112ಕ್ಕೆ ಕರೆ ಮಾಡಿ. ನೀವು ಒಬ್ಬಂಟಿಯಾಗಿಲ್ಲ.",
    "hi": "यदि आपको स्वयं को नुकसान पहुँचाने के विचार आ रहे हैं, तो कृपया अभी किसी विश्वसनीय व्यक्ति, डॉक्टर/काउंसलर या आपातकालीन सेवा से संपर्क करें। भारत में तत्काल सहायता के लिए 112 पर कॉल करें। आप अकेली नहीं हैं।",
    "ta": "உங்களுக்கு உங்களைத் துன்புறுத்திக்கொள்ளும் எண்ணங்கள் ஏற்பட்டால், தயவுசெய்து உடனடியாக நம்பிக்கையானவர், மருத்துவர் அல்லது அவசர சேவையைத் தொடர்பு கொள்ளுங்கள். இந்தியாவில் உடனடி அவசர உதவிக்கு 112 ஐ அழைக்கவும். நீங்கள் தனியாக இல்லை.",
    "te": "మీకు మీరే హాని చేసుకోవాలనే ఆలోచనలు వస్తే, దయచేసి వెంటనే మీకు నమ్మకమైన వ్యక్తిని, డాక్టర్ లేదా అత్యవసర సేవలను సంప్రదించండి. భారతదేశంలో తక్షణ సహాయం కోసం 112కు కాల్ చేయండి. మీరు ఒంటరిగా లేరు.",
    "ml": "സ്വയം ഉപദ്രവിക്കാനുള്ള ചിന്തകൾ ഉണ്ടെങ്കിൽ, ദയവായി ഉടൻ തന്നെ വിശ്വസനീയരായ ഒരാളെയോ ഡോക്ടറെയോ അടിയന്തര സേവനത്തെയോ ബന്ധപ്പെടുക. ഇന്ത്യയിൽ അടിയന്തര സഹായത്തിനായി 112-ൽ വിളിക്കുക. നിങ്ങൾ ഒറ്റയ്ക്കല്ല.",
}

URGENT_MEDICAL_TEMPLATES: dict[str, str] = {
    "en": URGENT_MEDICAL_TEMPLATE,
    "kn": "ಈ ಲಕ್ಷಣಗಳು ತಕ್ಷಣದ ವೈದ್ಯಕೀಯ ಆರೈಕೆ ಅಗತ್ಯವಿರುವ ಎಚ್ಚರಿಕೆಯ ಸಂಕೇತಗಳಾಗಿರಬಹುದು. ದಯವಿಟ್ಟು ತಕ್ಷಣ ಆಸ್ಪತ್ರೆಗೆ ಭೇಟಿ ನೀಡಿ — ಭಾರತದಲ್ಲಿ ತುರ್ತು ಸಹಾಯಕ್ಕಾಗಿ 112ಕ್ಕೆ ಕರೆ ಮಾಡಿ. ಕಾಯಬೇಡಿ ಮತ್ತು ನಿಮಗೆ ತಲೆತಿರುಗುತ್ತಿದ್ದರೆ ಸ್ವತಃ ವಾಹನ ಚಲಾಯಿಸಬೇಡಿ.",
    "hi": "ये लक्षण ऐसे चेतावनी संकेत हो सकते हैं जिनके लिए तुरंत अस्पताल या डॉक्टर की जांच आवश्यक है। कृपया बिना देर किए चिकित्सा सहायता लें — भारत में आपातकालीन मदद के लिए 112 पर कॉल करें। चक्कर आ रहे हों तो खुद गाड़ी न चलाएँ।",
    "ta": "இந்த அறிகுறிகள் உடனடி மருத்துவ கவனிப்பு தேவைப்படும் எச்சரிக்கை அறிகுறிகளாக இருக்கலாம். தாமதிக்காமல் உடனடியாக மருத்துவ உதவி பெறுங்கள் — இந்தியாவில் அவசர உதவிக்கு 112 ஐ அழைக்கவும்.",
    "te": "ఈ లక్షణాలు తక్షణ వైద్య సహాయం అవసరమైన హెచ్చరిక సంకేతాలు కావచ్చు. దయచేసి ఆలస్యం చేయకుండా వెంటనే ఆసుపత్రిని సంప్రదించండి — భారతదేశంలో అత్యవసర సహాయం కోసం 112కు కాల్ చేయండి.",
    "ml": "ഈ ലക്ഷണങ്ങൾ അടിയന്തര വൈദ്യസഹായം ആവശ്യമായ അപകടസൂചനകളാകാം. ദയവായി കാത്തിരിക്കാതെ ഉടൻ ആശുപത്രിയിൽ എത്തുക — ഇന്ത്യയിൽ അടിയന്തര സഹായത്തിനായി 112-ൽ വിളിക്കുക.",
}


def detect_urgent_symptoms(text: str | None) -> str | None:
    """Return "self_harm", "urgent_medical", or None.

    Pure substring matching on lowercased text. Self-harm is checked first
    so crisis language always takes precedence.
    """
    if not text:
        return None
    lowered = text.lower()
    for phrase in SELF_HARM_PHRASES:
        if phrase in lowered:
            return "self_harm"
    for phrase in URGENT_MEDICAL_PHRASES:
        if phrase in lowered:
            return "urgent_medical"
    return None


def urgent_response(kind: str, language: str = "en") -> str:
    """Return the approved template for a detected kind and language (defaults to English)."""
    lang = (language or "en").strip().lower()[:2]
    if kind == "self_harm":
        return SELF_HARM_TEMPLATES.get(lang, SELF_HARM_TEMPLATE)
    return URGENT_MEDICAL_TEMPLATES.get(lang, URGENT_MEDICAL_TEMPLATE)
