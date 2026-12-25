// Server-only 8-language legal chrome, metadata & executive summaries (#111 / VI-62).
// Imported ONLY by server components (LegalPage.jsx and app/{confidentialite,conditions-utilisation,conditions-generales-de-vente}/page.jsx):
// 0 bytes added to client JS chunks.
import { DEFAULT_LANGUAGE, localeOf, normalizeLanguage } from "./config.js";

const CHROME = Object.freeze({
  fr: {
    updatedOn: "Mise à jour le",
    provisional:
      "Version provisoire : les champs entre crochets restent à compléter.",
    inBrief: "En bref",
    referenceNotice: "",
    englishNotice:
      "Le texte qui fait foi est en anglais, ci-dessous : cette version s'applique aux personnes qui résident dans la région indiquée.",
  },
  en: {
    updatedOn: "Updated on",
    provisional:
      "Provisional version: bracketed fields remain to be completed.",
    inBrief: "In brief",
    referenceNotice:
      "Key points are summarized above in English. The legally binding text under French law appears below in French.",
    englishNotice: "",
  },
  es: {
    updatedOn: "Actualizado el",
    provisional:
      "Versión provisional: los campos entre corchetes quedan por completar.",
    inBrief: "En resumen",
    referenceNotice:
      "Los puntos clave se resumen arriba en español. El texto jurídicamente vinculante conforme al derecho francés figura abajo en francés.",
    englishNotice:
      "El texto vinculante está en inglés, a continuación: esta versión se aplica a quienes residen en la región indicada.",
  },
  de: {
    updatedOn: "Aktualisiert am",
    provisional:
      "Vorläufige Fassung: Felder in eckigen Klammern sind noch zu ergänzen.",
    inBrief: "Kurzfassung",
    referenceNotice:
      "Die wichtigsten Punkte sind oben auf Deutsch zusammengefasst. Der nach französischem Recht verbindliche Wortlaut steht unten auf Französisch.",
    englishNotice:
      "Der verbindliche Wortlaut steht unten auf Englisch: Diese Fassung gilt für Personen mit Wohnsitz in der angegebenen Region.",
  },
  it: {
    updatedOn: "Aggiornato il",
    provisional:
      "Versione provvisoria: i campi tra parentesi quadre restano da completare.",
    inBrief: "In breve",
    referenceNotice:
      "I punti principali sono riassunti sopra in italiano. Il testo legalmente vincolante secondo il diritto francese è riportato di seguito in francese.",
    englishNotice:
      "Il testo vincolante è in inglese, qui sotto: questa versione si applica a chi risiede nella regione indicata.",
  },
  nl: {
    updatedOn: "Bijgewerkt op",
    provisional:
      "Voorlopige versie: velden tussen vierkante haken moeten nog worden ingevuld.",
    inBrief: "In het kort",
    referenceNotice:
      "De kernpunten zijn hierboven in het Nederlands samengevat. De juridisch bindende tekst naar Frans recht staat hieronder in het Frans.",
    englishNotice:
      "De bindende tekst staat hieronder in het Engels: deze versie geldt voor wie in de aangegeven regio woont.",
  },
  pt: {
    updatedOn: "Atualizado em",
    provisional:
      "Versão provisória: os campos entre colchetes ainda precisam ser preenchidos.",
    inBrief: "Em resumo",
    referenceNotice:
      "Os pontos principais estão resumidos acima em português. O texto juridicamente vinculante sob a lei francesa aparece abaixo em francês.",
    englishNotice:
      "O texto vinculante está em inglês, abaixo: esta versão se aplica a quem reside na região indicada.",
  },
  ru: {
    updatedOn: "Обновлено",
    provisional:
      "Предварительная версия: поля в квадратных скобках ещё предстоит заполнить.",
    inBrief: "Кратко",
    referenceNotice:
      "Основные положения кратко изложены выше на русском языке. Юридически обязывающий текст по праву Франции приведён ниже на французском языке.",
    englishNotice:
      "Юридически обязывающий текст приведён ниже на английском языке: эта версия применяется к лицам, проживающим в указанном регионе.",
  },
});

const PAGES = Object.freeze({
  "/confidentialite": {
    en: {
      title: "Privacy",
      description:
        "How Agonetic Sport processes data with or without an account, Google sign-in, service providers, cookies, account deletion and your rights.",
      intro:
        "This page explains what data Agonetic Sport processes and how you can manage it.",
      facts: [
        ["Without an account", "Your choices stay in your browser."],
        [
          "With an account",
          "Email and password on Neon Auth; preferences and lists on AWS.",
        ],
        [
          "Google sign-in",
          "Your Google data is used solely to create your account and sign you in.",
        ],
        ["Deletion", "From “My account”, with immediate effect."],
      ],
    },
    es: {
      title: "Privacidad",
      description:
        "Qué datos trata Agonetic Sport con o sin cuenta, el inicio de sesión con Google, proveedores, cookies, eliminación de cuenta y tus derechos.",
      intro:
        "Esta página explica qué datos trata Agonetic Sport y cómo puedes ejercer tus derechos.",
      facts: [
        ["Sin cuenta", "Tus preferencias permanecen en tu navegador."],
        [
          "Con cuenta",
          "Correo y contraseña en Neon Auth; preferencias y listas en AWS.",
        ],
        [
          "Inicio con Google",
          "Tus datos de Google se usan únicamente para crear tu cuenta e iniciar sesión.",
        ],
        ["Eliminación", "Desde «Mi cuenta», con efecto inmediato."],
      ],
    },
    de: {
      title: "Datenschutz",
      description:
        "Welche Daten Agonetic Sport mit oder ohne Konto verarbeitet, Google-Anmeldung, Dienstleister, Cookies, Kontolöschung und Ihre Rechte.",
      intro:
        "Diese Seite erklärt, welche Daten Agonetic Sport verarbeitet und wie Sie darüber verfügen können.",
      facts: [
        ["Ohne Konto", "Ihre Einstellungen bleiben in Ihrem Browser."],
        [
          "Mit Konto",
          "E-Mail und Passwort bei Neon Auth; Einstellungen und Listen bei AWS.",
        ],
        [
          "Google-Anmeldung",
          "Ihre Google-Daten dienen ausschließlich der Kontoerstellung und Anmeldung.",
        ],
        ["Löschung", "Über „Mein Konto“, mit sofortiger Wirkung."],
      ],
    },
    it: {
      title: "Privacy",
      description:
        "Quali dati tratta Agonetic Sport con o senza account, accesso con Google, fornitori, cookie, eliminazione dell’account e i tuoi diritti.",
      intro:
        "Questa pagina spiega quali dati tratta Agonetic Sport e come puoi gestirli.",
      facts: [
        ["Senza account", "Le tue scelte restano nel tuo browser."],
        [
          "Con account",
          "Email e password su Neon Auth; preferenze e liste su AWS.",
        ],
        [
          "Accesso Google",
          "I dati Google servono unicamente a creare l’account e ad accedere.",
        ],
        ["Eliminazione", "Da «Il mio account», con effetto immediato."],
      ],
    },
    nl: {
      title: "Privacy",
      description:
        "Welke gegevens Agonetic Sport verwerkt met of zonder account, inloggen met Google, leveranciers, cookies, accountverwijdering en jouw rechten.",
      intro:
        "Deze pagina legt uit welke gegevens Agonetic Sport verwerkt en hoe je daar controle over houdt.",
      facts: [
        ["Zonder account", "Jouw keuzes blijven in je browser."],
        [
          "Met account",
          "E-mail en wachtwoord bij Neon Auth; voorkeuren en lijsten bij AWS.",
        ],
        [
          "Inloggen met Google",
          "Je Google-gegevens worden uitsluitend gebruikt voor aanmaken en inloggen.",
        ],
        ["Verwijderen", "Via “Mijn account”, met onmiddellijk effect."],
      ],
    },
    pt: {
      title: "Privacidade",
      description:
        "Quais dados a Agonetic Sport trata com ou sem conta, login com Google, fornecedores, cookies, exclusão de conta e seus direitos.",
      intro:
        "Esta página explica quais dados a Agonetic Sport trata e como você pode gerenciá-los.",
      facts: [
        ["Sem conta", "Suas escolhas permanecem no seu navegador."],
        [
          "Com conta",
          "E-mail e senha no Neon Auth; preferências e listas na AWS.",
        ],
        [
          "Login com Google",
          "Seus dados do Google servem apenas para criar sua conta e fazer login.",
        ],
        ["Exclusão", "Em “Minha conta”, com efeito imediato."],
      ],
    },
    ru: {
      title: "Конфиденциальность",
      description:
        "Какие данные обрабатывает Agonetic Sport с аккаунтом и без него, вход через Google, провайдеры, файлы cookie, удаление аккаунта и ваши права.",
      intro:
        "На этой странице объясняется, какие данные обрабатывает Agonetic Sport и как вы можете ими управлять.",
      facts: [
        ["Без аккаунта", "Ваши настройки сохраняются только в браузере."],
        [
          "С аккаунтом",
          "Почта и пароль в Neon Auth; настройки и списки в AWS.",
        ],
        [
          "Вход через Google",
          "Данные Google используются только для создания аккаунта и входа.",
        ],
        ["Удаление", "В разделе «Мой аккаунт», вступает в силу немедленно."],
      ],
    },
  },
  "/conditions-utilisation": {
    en: {
      title: "Terms of use",
      description:
        "Agonetic Sport terms of use: service scope, accounts, free access, data, grades and forecasts, sources, intellectual property and liability.",
      facts: [
        ["Free", "The site is free; paid plans can add extra tools."],
        [
          "Informational",
          "Grades, probabilities and forecasts are provided for information only, without warranty.",
        ],
        ["Account", "Optional, deletable at any time from “My account”."],
      ],
    },
    es: {
      title: "Condiciones de uso",
      description:
        "Condiciones de uso de Agonetic Sport: el servicio, la cuenta, gratuidad, datos, notas y pronósticos, fuentes, propiedad intelectual y responsabilidad.",
      facts: [
        [
          "Gratis",
          "El sitio es gratuito; los planes de pago añaden herramientas.",
        ],
        [
          "Informativo",
          "Las notas, probabilidades y pronósticos se ofrecen a título informativo, sin garantía.",
        ],
        [
          "Cuenta",
          "Opcional, eliminable en cualquier momento desde «Mi cuenta».",
        ],
      ],
    },
    de: {
      title: "Nutzungsbedingungen",
      description:
        "Nutzungsbedingungen von Agonetic Sport: Dienst, Konto, kostenlose Nutzung, Daten, Noten und Prognosen, Quellen, Urheberrecht und Haftung.",
      facts: [
        [
          "Kostenlos",
          "Die Website ist kostenlos; Bezahltarife fügen weitere Werkzeuge hinzu.",
        ],
        [
          "Hinweise",
          "Noten, Wahrscheinlichkeiten und Prognosen dienen nur zur Information, ohne Gewähr.",
        ],
        ["Konto", "Optional und jederzeit unter „Mein Konto“ löschbar."],
      ],
    },
    it: {
      title: "Condizioni d’uso",
      description:
        "Condizioni d’uso di Agonetic Sport: servizio, account, gratuità, dati, voti e pronostici, fonti, proprietà intellettuale e responsabilità.",
      facts: [
        [
          "Gratuito",
          "Il sito è gratuito; i piani a pagamento aggiungono strumenti.",
        ],
        [
          "Informazioni",
          "Voti, probabilità e pronostici sono forniti a scopo informativo, senza garanzia.",
        ],
        [
          "Account",
          "Facoltativo, eliminabile in qualsiasi momento da «Il mio account».",
        ],
      ],
    },
    nl: {
      title: "Gebruiksvoorwaarden",
      description:
        "Gebruiksvoorwaarden van Agonetic Sport: de dienst, account, gratis gebruik, gegevens, cijfers en prognoses, bronnen, intellectueel eigendom en aansprakelijkheid.",
      facts: [
        [
          "Gratis",
          "De site is gratis; betaalde pakketten voegen extra tools toe.",
        ],
        [
          "Informatief",
          "Cijfers, kansen en prognoses zijn uitsluitend informatief, zonder garantie.",
        ],
        [
          "Account",
          "Optioneel en op elk moment verwijderbaar via “Mijn account”.",
        ],
      ],
    },
    pt: {
      title: "Termos de uso",
      description:
        "Termos de uso da Agonetic Sport: serviço, conta, gratuidade, dados, notas e previsões, fontes, propriedade intelectual e responsabilidade.",
      facts: [
        [
          "Gratuito",
          "O site é gratuito; os planos pagos acrescentam ferramentas.",
        ],
        [
          "Informativo",
          "Notas, probabilidades e previsões são fornecidas apenas para informação, sem garantia.",
        ],
        [
          "Conta",
          "Opcional, podendo ser excluída a qualquer momento em “Minha conta”.",
        ],
      ],
    },
    ru: {
      title: "Условия использования",
      description:
        "Условия использования Agonetic Sport: сервис, аккаунт, бесплатный доступ, данные, оценки и прогнозы, источники, интеллектуальная собственность и ответственность.",
      facts: [
        [
          "Бесплатно",
          "Сайт бесплатный; платные тарифы добавляют дополнительные инструменты.",
        ],
        [
          "Справочно",
          "Оценки, вероятности и прогнозы носят информационный характер без гарантий.",
        ],
        [
          "Аккаунт",
          "Необязателен и может быть удалён в любой момент в разделе «Мой аккаунт».",
        ],
      ],
    },
  },
  "/conditions-generales-de-vente": {
    en: {
      title: "Terms of sale",
      description:
        "Terms of sale for Agonetic Sport paid subscriptions: plans and pricing, sign-up, Stripe payments, renewal, cancellation, withdrawal right and mediation.",
      intro:
        "These terms govern the sale of paid Agonetic Sport subscriptions, monthly or annual.",
      facts: [
        ["Free trial", "Nothing is charged during a trial; one per person."],
        ["No commitment", "Cancel any time from “My account”."],
        [
          "14 days",
          "To withdraw after subscribing, online, with no reason required.",
        ],
        ["Payment", "By card via Stripe at each billing cycle."],
      ],
    },
    es: {
      title: "Condiciones de venta",
      description:
        "Condiciones de venta de las suscripciones de Agonetic Sport: planes, precios, pago con Stripe, renovación, cancelación, desistimiento y mediación.",
      intro:
        "Estas condiciones rigen la venta de las suscripciones de pago de Agonetic Sport, mensuales o anuales.",
      facts: [
        [
          "Prueba gratuita",
          "No se cobra nada durante la prueba; una por persona.",
        ],
        [
          "Sin permanencia",
          "Cancelable en cualquier momento desde «Mi cuenta».",
        ],
        [
          "14 días",
          "Derecho de desistimiento tras la suscripción, sin motivo.",
        ],
        ["Pago", "Con tarjeta, mediante Stripe, en cada renovación."],
      ],
    },
    de: {
      title: "Verkaufsbedingungen",
      description:
        "Verkaufsbedingungen für kostenpflichtige Agonetic-Sport-Abos: Tarife, Preise, Stripe-Zahlung, Verlängerung, Kündigung, Widerruf und Schlichtung.",
      intro:
        "Diese Bedingungen regeln den Verkauf kostenpflichtiger Agonetic-Sport-Abonnements (monatlich oder jährlich).",
      facts: [
        [
          "Kostenloser Test",
          "Während des Tests wird nichts abgebucht; einer pro Person.",
        ],
        ["Keine Bindung", "Jederzeit unter „Mein Konto“ kündbar."],
        ["14 Tage", "Widerrufsrecht nach Abschluss ohne Angabe von Gründen."],
        ["Zahlung", "Per Karte über Stripe zu jedem Abrechnungszeitraum."],
      ],
    },
    it: {
      title: "Condizioni di vendita",
      description:
        "Condizioni di vendita degli abbonamenti Agonetic Sport: piani, prezzi, pagamento con Stripe, rinnovo, disdetta, recesso e mediazione.",
      intro:
        "Queste condizioni regolano la vendita degli abbonamenti a pagamento di Agonetic Sport, mensili o annuali.",
      facts: [
        [
          "Prova gratuita",
          "Durante la prova non viene addebitato nulla; una per persona.",
        ],
        [
          "Senza vincoli",
          "Disdicibile in qualsiasi momento da «Il mio account».",
        ],
        [
          "14 giorni",
          "Diritto di recesso dopo la sottoscrizione, senza motivo.",
        ],
        ["Pagamento", "Con carta tramite Stripe a ogni scadenza."],
      ],
    },
    nl: {
      title: "Verkoopvoorwaarden",
      description:
        "Verkoopvoorwaarden van betaalde Agonetic Sport-abonnementen: pakketten, prijzen, Stripe-betaling, verlenging, opzegging, herroeping en bemiddeling.",
      intro:
        "Deze voorwaarden regelen de verkoop van betaalde Agonetic Sport-abonnementen, per maand of per jaar.",
      facts: [
        [
          "Gratis proefperiode",
          "Tijdens de proefperiode wordt niets afgeschreven; één per persoon.",
        ],
        ["Vrijblijvend", "Op elk moment opzegbaar via “Mijn account”."],
        ["14 dagen", "Herroepingsrecht na afsluiten, zonder opgaaf van reden."],
        ["Betaling", "Per kaart via Stripe bij elke termijn."],
      ],
    },
    pt: {
      title: "Termos de venda",
      description:
        "Termos de venda das assinaturas pagas da Agonetic Sport: planos, preços, pagamento com Stripe, renovação, cancelamento, arrependimento e mediação.",
      intro:
        "Estes termos regem a venda das assinaturas pagas da Agonetic Sport, mensais ou anuais.",
      facts: [
        ["Teste gratuito", "Nada é cobrado durante o teste; um por pessoa."],
        ["Sem fidelidade", "Cancelável a qualquer momento em “Minha conta”."],
        [
          "14 dias",
          "Direito de arrependimento após a assinatura, sem justificativa.",
        ],
        ["Pagamento", "Por cartão via Stripe a cada renovação."],
      ],
    },
    ru: {
      title: "Условия продажи",
      description:
        "Условия продажи платных подписок Agonetic Sport: тарифы и цены, оформление, оплата через Stripe, продление, отмена, право на отказ и медиация.",
      intro:
        "Эти условия регулируют продажу платных подписок Agonetic Sport с помесячной или годовой оплатой.",
      facts: [
        [
          "Пробный период",
          "Во время пробного периода ничего не списывается; один на человека.",
        ],
        ["Без обязательств", "Отмена в любой момент в разделе «Мой аккаунт»."],
        ["14 дней", "Право на отказ после оформления без указания причины."],
        [
          "Оплата",
          "Банковской картой через Stripe в каждом платёжном периоде.",
        ],
      ],
    },
  },
});

// The « Version » switcher of the terms of sale (LegalPage.jsx): its label and the name of each regional version
// (src/content/legal-regions.js).
const REGION_LABELS = Object.freeze({
  fr: {
    label: "Version",
    eu: "Europe",
    uk: "Royaume-Uni",
    us: "États-Unis",
    intl: "Autres pays",
  },
  en: {
    label: "Version",
    eu: "Europe",
    uk: "United Kingdom",
    us: "United States",
    intl: "Other countries",
  },
  es: {
    label: "Versión",
    eu: "Europa",
    uk: "Reino Unido",
    us: "Estados Unidos",
    intl: "Otros países",
  },
  de: {
    label: "Fassung",
    eu: "Europa",
    uk: "Vereinigtes Königreich",
    us: "USA",
    intl: "Andere Länder",
  },
  it: {
    label: "Versione",
    eu: "Europa",
    uk: "Regno Unito",
    us: "Stati Uniti",
    intl: "Altri paesi",
  },
  nl: {
    label: "Versie",
    eu: "Europa",
    uk: "Verenigd Koninkrijk",
    us: "Verenigde Staten",
    intl: "Andere landen",
  },
  pt: {
    label: "Versão",
    eu: "Europa",
    uk: "Reino Unido",
    us: "Estados Unidos",
    intl: "Outros países",
  },
  ru: {
    label: "Версия",
    eu: "Европа",
    uk: "Великобритания",
    us: "США",
    intl: "Другие страны",
  },
});

const SIBLING_TITLES = Object.freeze({
  "/confidentialite/": {
    fr: "Confidentialité",
    en: "Privacy",
    es: "Privacidad",
    de: "Datenschutz",
    it: "Privacy",
    nl: "Privacy",
    pt: "Privacidade",
    ru: "Конфиденциальность",
  },
  "/conditions-utilisation/": {
    fr: "Conditions d’utilisation",
    en: "Terms of use",
    es: "Condiciones de uso",
    de: "Nutzungsbedingungen",
    it: "Condizioni d’uso",
    nl: "Gebruiksvoorwaarden",
    pt: "Termos de uso",
    ru: "Условия использования",
  },
  "/conditions-generales-de-vente/": {
    fr: "Conditions générales de vente",
    en: "Terms of sale",
    es: "Condiciones de venta",
    de: "Verkaufsbedingungen",
    it: "Condizioni di vendita",
    nl: "Verkoopvoorwaarden",
    pt: "Termos de venda",
    ru: "Условия продажи",
  },
});

export function legalChrome(lang = DEFAULT_LANGUAGE) {
  const code = normalizeLanguage(lang) || DEFAULT_LANGUAGE;
  return CHROME[code] || CHROME.fr;
}

export function legalPageCopy(path, lang = DEFAULT_LANGUAGE) {
  const code = normalizeLanguage(lang) || DEFAULT_LANGUAGE;
  if (code === "fr") return null;
  return PAGES[path]?.[code] || null;
}

export function legalRegionLabels(lang = DEFAULT_LANGUAGE) {
  const code = normalizeLanguage(lang) || DEFAULT_LANGUAGE;
  return REGION_LABELS[code] || REGION_LABELS.fr;
}

export function legalSiblingTitle(path, fallback, lang = DEFAULT_LANGUAGE) {
  const code = normalizeLanguage(lang) || DEFAULT_LANGUAGE;
  return SIBLING_TITLES[path]?.[code] || fallback;
}

export function formatLegalDate(iso, lang = DEFAULT_LANGUAGE) {
  const locale = localeOf(lang);
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  })
    .format(new Date(`${iso}T00:00:00Z`))
    .replace(/[\u00a0\u2009\u202f]/g, " ");
}
