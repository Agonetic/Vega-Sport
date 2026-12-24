// Server-only texts of a subscription in 8 languages, as legal-server.js: what is said just before the payment page
// (components/PlanOrder.jsx) and the withdrawal's page and receipt (/retractation). What the law asks to be said there is
// listed in docs/COMPTES_SITE.md section 15.
import { DEFAULT_LANGUAGE, normalizeLanguage } from "./config.js";

const ORDER = {
  fr: {
    trialMonth:
      "Gratuit jusqu’au {date}. Ce jour-là {price}, puis chaque mois.",
    trialYear:
      "Gratuit jusqu’au {date}. Ce jour-là {price}, puis chaque année.",
    nowMonth: "{price} aujourd’hui, puis chaque mois.",
    nowYear: "{price} aujourd’hui, puis chaque année.",
    tax: "Prix TTC. Renouvellement automatique jusqu’à résiliation, sans engagement.",
    cancel:
      "Résiliable à tout moment depuis « Mon compte », avec « Gérer mon abonnement ». L’accès reste ouvert jusqu’à la fin de la période payée.",
    withdraw:
      "14 jours pour vous rétracter : seule la part déjà utilisée reste due.",
    withdrawTrial:
      "14 jours pour vous rétracter : seule la part déjà utilisée reste due, jamais les jours gratuits.",
    how: "Comment faire",
    reminderTrial:
      "Un e-mail vous prévient 3 jours avant la fin des jours gratuits.",
    reminderMonth:
      "Tous les 6 mois, un e-mail vous rappelle votre abonnement 7 jours avant le paiement.",
    reminderYear: "Un rappel par e-mail 35 jours avant chaque renouvellement.",
    change: "Un changement de prix est annoncé par e-mail 30 jours avant.",
    payTrial: "Commencer l’essai, paiement le {date}",
    pay: "S’abonner et payer",
    leaving: "Ouverture de la page de paiement…",
    back: "Annuler",
    thanks: "Merci. Votre offre s’ouvre dans quelques secondes.",
    opened: "{plan} est ouvert sur votre compte.",
    slow: "Votre offre n’est pas encore ouverte. Réessayez dans une minute : vous ne paierez pas deux fois.",
    signIn: "Connectez-vous pour retrouver votre offre.",
    first: "Premier paiement le {date}.",
    resume: "Revenir à la page",
    endsTrial: "Met fin à l’essai gratuit : paiement dès aujourd’hui.",
  },
  en: {
    trialMonth: "Free until {date}. {price} on that day, then every month.",
    trialYear: "Free until {date}. {price} on that day, then every year.",
    nowMonth: "{price} today, then every month.",
    nowYear: "{price} today, then every year.",
    tax: "Tax included. Renews automatically until you cancel, no commitment.",
    cancel:
      "Cancel at any time in “My account”, with “Manage my subscription”. You keep access until the end of the period you paid for.",
    withdraw: "14 days to withdraw: you only pay for the part already used.",
    withdrawTrial:
      "14 days to withdraw: you only pay for the part already used, never for the free days.",
    how: "How it works",
    reminderTrial: "An email tells you 3 days before the free days end.",
    reminderMonth:
      "Every 6 months, an email reminds you of your subscription 7 days before the payment.",
    reminderYear: "An email reminder 35 days before each renewal.",
    change: "A price change is announced by email 30 days before.",
    payTrial: "Start the trial, payment on {date}",
    pay: "Subscribe and pay",
    leaving: "Opening the payment page…",
    back: "Cancel",
    thanks: "Thank you. Your plan opens in a few seconds.",
    opened: "{plan} is open on your account.",
    slow: "Your plan is not open yet. Try again in a minute: you will not pay twice.",
    signIn: "Sign in to find your plan.",
    first: "First payment on {date}.",
    resume: "Back to the page",
    endsTrial: "Ends the free trial: payment starts today.",
  },
  es: {
    trialMonth: "Gratis hasta el {date}. Ese día {price}, y después cada mes.",
    trialYear: "Gratis hasta el {date}. Ese día {price}, y después cada año.",
    nowMonth: "{price} hoy, y después cada mes.",
    nowYear: "{price} hoy, y después cada año.",
    tax: "Impuestos incluidos. Renovación automática hasta que canceles, sin permanencia.",
    cancel:
      "Cancela cuando quieras en «Mi cuenta», con «Gestionar mi suscripción». Conservas el acceso hasta el final del periodo pagado.",
    withdraw: "14 días para desistir: solo pagas la parte ya utilizada.",
    withdrawTrial:
      "14 días para desistir: solo pagas la parte ya utilizada, nunca los días gratis.",
    how: "Cómo hacerlo",
    reminderTrial:
      "Un correo te avisa 3 días antes de que terminen los días gratis.",
    reminderMonth:
      "Cada 6 meses, un correo te recuerda tu suscripción 7 días antes del pago.",
    reminderYear:
      "Un recordatorio por correo 35 días antes de cada renovación.",
    change: "Un cambio de precio se anuncia por correo 30 días antes.",
    payTrial: "Empezar la prueba, pago el {date}",
    pay: "Suscribirse y pagar",
    leaving: "Abriendo la página de pago…",
    back: "Cancelar",
    thanks: "Gracias. Tu plan se abre en unos segundos.",
    opened: "{plan} está abierto en tu cuenta.",
    slow: "Tu plan todavía no está abierto. Inténtalo en un minuto: no pagarás dos veces.",
    signIn: "Inicia sesión para ver tu plan.",
    first: "Primer pago el {date}.",
    resume: "Volver a la página",
    endsTrial: "Termina la prueba gratuita: el pago empieza hoy.",
  },
  pt: {
    trialMonth: "Grátis até {date}. Nesse dia {price}, depois todos os meses.",
    trialYear: "Grátis até {date}. Nesse dia {price}, depois todos os anos.",
    nowMonth: "{price} hoje, depois todos os meses.",
    nowYear: "{price} hoje, depois todos os anos.",
    tax: "Impostos incluídos. Renovação automática até ao cancelamento, sem fidelidade.",
    cancel:
      "Cancele quando quiser em “Minha conta”, com “Gerir a minha assinatura”. O acesso continua até o fim do período pago.",
    withdraw: "14 dias para desistir: só paga a parte já utilizada.",
    withdrawTrial:
      "14 dias para desistir: só paga a parte já utilizada, nunca os dias grátis.",
    how: "Como fazer",
    reminderTrial: "Um e-mail avisa 3 dias antes do fim dos dias grátis.",
    reminderMonth:
      "A cada 6 meses, um e-mail lembra a sua assinatura 7 dias antes do pagamento.",
    reminderYear: "Um lembrete por e-mail 35 dias antes de cada renovação.",
    change: "Uma alteração de preço é anunciada por e-mail 30 dias antes.",
    payTrial: "Começar o teste, pagamento em {date}",
    pay: "Assinar e pagar",
    leaving: "A abrir a página de pagamento…",
    back: "Cancelar",
    thanks: "Obrigado. O seu plano abre dentro de segundos.",
    opened: "{plan} está aberto na sua conta.",
    slow: "O seu plano ainda não abriu. Tente dentro de um minuto: não pagará duas vezes.",
    signIn: "Inicie sessão para ver o seu plano.",
    first: "Primeiro pagamento em {date}.",
    resume: "Voltar à página",
    endsTrial: "Termina o teste grátis: o pagamento começa hoje.",
  },
  de: {
    trialMonth:
      "Kostenlos bis {date}. An diesem Tag {price}, danach jeden Monat.",
    trialYear:
      "Kostenlos bis {date}. An diesem Tag {price}, danach jedes Jahr.",
    nowMonth: "Heute {price}, danach jeden Monat.",
    nowYear: "Heute {price}, danach jedes Jahr.",
    tax: "Inklusive Steuern. Automatische Verlängerung bis zur Kündigung, ohne Mindestlaufzeit.",
    cancel:
      "Jederzeit unter „Mein Konto“ mit „Abo verwalten“ kündbar. Der Zugang bleibt bis zum Ende des bezahlten Zeitraums offen.",
    withdraw:
      "14 Tage Widerrufsrecht: Sie zahlen nur den bereits genutzten Anteil.",
    withdrawTrial:
      "14 Tage Widerrufsrecht: Sie zahlen nur den bereits genutzten Anteil, nie die kostenlosen Tage.",
    how: "So geht es",
    reminderTrial:
      "Eine E-Mail erinnert Sie 3 Tage vor dem Ende der kostenlosen Tage.",
    reminderMonth:
      "Alle 6 Monate erinnert Sie eine E-Mail 7 Tage vor der Zahlung an Ihr Abonnement.",
    reminderYear: "Eine Erinnerung per E-Mail 35 Tage vor jeder Verlängerung.",
    change: "Eine Preisänderung wird 30 Tage vorher per E-Mail angekündigt.",
    payTrial: "Probezeit starten, Zahlung am {date}",
    pay: "Zahlungspflichtig abonnieren",
    leaving: "Zahlungsseite wird geöffnet…",
    back: "Abbrechen",
    thanks: "Danke. Ihr Angebot öffnet sich in wenigen Sekunden.",
    opened: "{plan} ist in Ihrem Konto freigeschaltet.",
    slow: "Ihr Tarif ist noch nicht offen. Versuchen Sie es in einer Minute erneut: Sie zahlen nicht zweimal.",
    signIn: "Melden Sie sich an, um Ihren Tarif zu sehen.",
    first: "Erste Zahlung am {date}.",
    resume: "Zurück zur Seite",
    endsTrial: "Beendet die Testphase: Die Zahlung beginnt heute.",
  },
  nl: {
    trialMonth: "Gratis tot {date}. Die dag {price}, daarna elke maand.",
    trialYear: "Gratis tot {date}. Die dag {price}, daarna elk jaar.",
    nowMonth: "Vandaag {price}, daarna elke maand.",
    nowYear: "Vandaag {price}, daarna elk jaar.",
    tax: "Inclusief btw. Automatische verlenging tot je opzegt, zonder verplichting.",
    cancel:
      "Altijd opzegbaar via ‘Mijn account’, met ‘Mijn abonnement beheren’. Je houdt toegang tot het einde van de betaalde periode.",
    withdraw: "14 dagen om te herroepen: je betaalt alleen het gebruikte deel.",
    withdrawTrial:
      "14 dagen om te herroepen: je betaalt alleen het gebruikte deel, nooit de gratis dagen.",
    how: "Hoe het werkt",
    reminderTrial:
      "Een e-mail waarschuwt je 3 dagen voor het einde van de gratis dagen.",
    reminderMonth:
      "Elke 6 maanden herinnert een e-mail je 7 dagen voor de betaling aan je abonnement.",
    reminderYear: "Een herinnering per e-mail 35 dagen voor elke verlenging.",
    change: "Een prijswijziging wordt 30 dagen vooraf per e-mail aangekondigd.",
    payTrial: "Proefperiode starten, betaling op {date}",
    pay: "Abonneren en betalen",
    leaving: "Betaalpagina wordt geopend…",
    back: "Annuleren",
    thanks: "Bedankt. Je abonnement opent over enkele seconden.",
    opened: "{plan} is geopend op je account.",
    slow: "Je abonnement is nog niet open. Probeer het over een minuut opnieuw: je betaalt niet twee keer.",
    signIn: "Log in om je abonnement te zien.",
    first: "Eerste betaling op {date}.",
    resume: "Terug naar de pagina",
    endsTrial: "Beëindigt de proefperiode: de betaling begint vandaag.",
  },
  it: {
    trialMonth: "Gratis fino al {date}. Quel giorno {price}, poi ogni mese.",
    trialYear: "Gratis fino al {date}. Quel giorno {price}, poi ogni anno.",
    nowMonth: "{price} oggi, poi ogni mese.",
    nowYear: "{price} oggi, poi ogni anno.",
    tax: "Tasse incluse. Rinnovo automatico fino alla disdetta, senza vincoli.",
    cancel:
      "Disdici quando vuoi da «Il mio account», con «Gestisci l’abbonamento». L’accesso resta aperto fino alla fine del periodo pagato.",
    withdraw: "14 giorni per recedere: paghi solo la parte già usata.",
    withdrawTrial:
      "14 giorni per recedere: paghi solo la parte già usata, mai i giorni gratuiti.",
    how: "Come fare",
    reminderTrial:
      "Un’e-mail ti avvisa 3 giorni prima della fine dei giorni gratuiti.",
    reminderMonth:
      "Ogni 6 mesi un’e-mail ti ricorda l’abbonamento 7 giorni prima del pagamento.",
    reminderYear: "Un promemoria via e-mail 35 giorni prima di ogni rinnovo.",
    change: "Una modifica del prezzo è annunciata via e-mail 30 giorni prima.",
    payTrial: "Inizia la prova, pagamento il {date}",
    pay: "Abbonati e paga",
    leaving: "Apertura della pagina di pagamento…",
    back: "Annulla",
    thanks: "Grazie. La tua offerta si apre tra pochi secondi.",
    opened: "{plan} è aperto sul tuo account.",
    slow: "Il tuo piano non è ancora aperto. Riprova tra un minuto: non pagherai due volte.",
    signIn: "Accedi per ritrovare il tuo piano.",
    first: "Primo pagamento il {date}.",
    resume: "Torna alla pagina",
    endsTrial: "Termina la prova gratuita: il pagamento parte oggi.",
  },
  ru: {
    trialMonth: "Бесплатно до {date}. В этот день {price}, затем каждый месяц.",
    trialYear: "Бесплатно до {date}. В этот день {price}, затем каждый год.",
    nowMonth: "{price} сегодня, затем каждый месяц.",
    nowYear: "{price} сегодня, затем каждый год.",
    tax: "Налоги включены. Автоматическое продление до отмены, без обязательств.",
    cancel:
      "Отмена в любой момент: «Мой аккаунт», «Управлять подпиской». Доступ сохранится до конца оплаченного периода.",
    withdraw:
      "14 дней на отказ от договора: оплачивается только использованная часть.",
    withdrawTrial:
      "14 дней на отказ от договора: оплачивается только использованная часть, но не бесплатные дни.",
    how: "Как это сделать",
    reminderTrial: "Письмо придёт за 3 дня до конца бесплатных дней.",
    reminderMonth:
      "Каждые 6 месяцев письмо напомнит о подписке за 7 дней до платежа.",
    reminderYear: "Напоминание по e-mail за 35 дней до каждого продления.",
    change: "Об изменении цены сообщим по e-mail за 30 дней.",
    payTrial: "Начать пробный период, оплата {date}",
    pay: "Подписаться и оплатить",
    leaving: "Открываем страницу оплаты…",
    back: "Отмена",
    thanks: "Спасибо. Тариф откроется через несколько секунд.",
    opened: "{plan} открыт в вашем аккаунте.",
    slow: "Тариф ещё не открыт. Повторите через минуту: дважды платить не придётся.",
    signIn: "Войдите, чтобы увидеть свой тариф.",
    first: "Первый платёж: {date}.",
    resume: "Вернуться на страницу",
    endsTrial: "Завершает пробный период: оплата начинается сегодня.",
  },
};

const WITHDRAWAL = {
  fr: {
    title: "Rétractation",
    meta: "Renoncer à un abonnement Vega Sport dans les 14 jours, en ligne et sans connexion.",
    intro:
      "Vous avez 14 jours après votre souscription pour renoncer à votre abonnement, sans donner de raison. Il s’arrête alors tout de suite et vous êtes remboursé de la part non utilisée. Les jours d’essai ne sont jamais facturés.",
    signedIn:
      "Vous êtes connecté : l’arrêt et le remboursement se font aussitôt.",
    signedOut:
      "Sans connexion, votre déclaration compte dès son envoi et nous arrêtons l’abonnement à la main. Pour un arrêt immédiat, connectez-vous d’abord.",
    name: "Votre nom",
    account: "E-mail de l’abonnement",
    receipt: "E-mail où recevoir l’accusé de réception",
    statement: "Je renonce à mon contrat d’abonnement à Vega Sport.",
    letter:
      "Moi, {name}, je renonce à mon contrat d’abonnement à Vega Sport, souscrit avec l’adresse {account}.",
    confirm: "Confirmer la rétractation",
    sending: "Envoi…",
    received:
      "Votre déclaration est enregistrée ({at}). L’accusé de réception part à {email}.",
    done: "Votre abonnement est arrêté.",
    refunded:
      "{amount} vous sont remboursés sur votre moyen de paiement, sous 5 à 10 jours.",
    late: "Le délai de 14 jours semble passé : votre abonnement continue pour l’instant. Nous vérifions votre déclaration et vous répondons par e-mail. Pour ne plus être prélevé, résiliez depuis « Mon compte ».",
    byHand:
      "Nous arrêtons l’abonnement et vous remboursons au plus tard dans 14 jours.",
    none: "Aucun abonnement en cours sur ce compte. Nous vérifions à la main et vous répondons par e-mail.",
    failed: "L’envoi n’a pas abouti. Réessayez dans un instant.",
    limited: "Trop d’envois. Réessayez dans quelques minutes.",
    invalid: "Vérifiez votre nom et les deux adresses e-mail.",
    mail: [
      "Accusé de réception de votre rétractation",
      "Nous avons bien reçu votre déclaration de rétractation.",
      "Reçue le",
      "Ce message confirme la réception de votre déclaration. Conservez-le.",
    ],
  },
  en: {
    title: "Withdrawal",
    meta: "Withdraw from a Vega Sport subscription within 14 days, online and without signing in.",
    intro:
      "You have 14 days after subscribing to withdraw, without giving a reason. The subscription then stops at once and the unused part is refunded. Trial days are never charged.",
    signedIn:
      "You are signed in: the subscription stops and the refund starts right away.",
    signedOut:
      "Without signing in, your statement counts from the moment you send it and we stop the subscription by hand. To stop it at once, sign in first.",
    name: "Your name",
    account: "Email of the subscription",
    receipt: "Email for the acknowledgement",
    statement: "I withdraw from my Vega Sport subscription contract.",
    letter:
      "I, {name}, withdraw from my Vega Sport subscription contract, taken out with the address {account}.",
    confirm: "Confirm withdrawal",
    sending: "Sending…",
    received:
      "Your statement is recorded ({at}). The acknowledgement is on its way to {email}.",
    done: "Your subscription is stopped.",
    refunded:
      "{amount} will be refunded to your payment method within 5 to 10 days.",
    late: "The 14 days seem to be over: your subscription goes on for now. We are checking your statement and will answer by email. To stop being charged, cancel in “My account”.",
    byHand:
      "We will stop the subscription and refund you within 14 days at the latest.",
    none: "There is no running subscription on this account. We will check by hand and answer by email.",
    failed: "It could not be sent. Try again in a moment.",
    limited: "Too many attempts. Try again in a few minutes.",
    invalid: "Check your name and both email addresses.",
    mail: [
      "Acknowledgement of your withdrawal",
      "We have received your withdrawal statement.",
      "Received on",
      "This message confirms that we received your statement. Please keep it.",
    ],
  },
  es: {
    title: "Desistimiento",
    meta: "Desistir de una suscripción a Vega Sport en 14 días, en línea y sin iniciar sesión.",
    intro:
      "Tienes 14 días desde la suscripción para desistir, sin dar ningún motivo. La suscripción se detiene de inmediato y se te devuelve la parte no utilizada. Los días de prueba nunca se cobran.",
    signedIn:
      "Has iniciado sesión: la suscripción se detiene y el reembolso empieza de inmediato.",
    signedOut:
      "Sin iniciar sesión, tu declaración cuenta desde el envío y detenemos la suscripción a mano. Para detenerla al momento, inicia sesión primero.",
    name: "Tu nombre",
    account: "Correo de la suscripción",
    receipt: "Correo para el acuse de recibo",
    statement: "Desisto de mi contrato de suscripción a Vega Sport.",
    letter:
      "Yo, {name}, desisto de mi contrato de suscripción a Vega Sport, hecho con la dirección {account}.",
    confirm: "Confirmar el desistimiento",
    sending: "Enviando…",
    received:
      "Tu declaración está registrada ({at}). El acuse de recibo se envía a {email}.",
    done: "Tu suscripción está detenida.",
    refunded:
      "Te devolvemos {amount} en tu medio de pago, en un plazo de 5 a 10 días.",
    late: "Parece que los 14 días han pasado: tu suscripción continúa por ahora. Revisamos tu declaración y te respondemos por correo. Para que no se te cobre más, cancela en «Mi cuenta».",
    byHand:
      "Detendremos la suscripción y te reembolsaremos en 14 días como máximo.",
    none: "No hay ninguna suscripción activa en esta cuenta. Lo revisamos a mano y te respondemos por correo.",
    failed: "No se ha podido enviar. Inténtalo de nuevo en un momento.",
    limited: "Demasiados envíos. Inténtalo en unos minutos.",
    invalid: "Revisa tu nombre y las dos direcciones de correo.",
    mail: [
      "Acuse de recibo de tu desistimiento",
      "Hemos recibido tu declaración de desistimiento.",
      "Recibida el",
      "Este mensaje confirma la recepción de tu declaración. Guárdalo.",
    ],
  },
  pt: {
    title: "Desistência",
    meta: "Desistir de uma assinatura Vega Sport em 14 dias, on-line e sem entrar na conta.",
    intro:
      "Tem 14 dias após a assinatura para desistir, sem indicar motivo. A assinatura termina de imediato e a parte não utilizada é reembolsada. Os dias de teste nunca são cobrados.",
    signedIn:
      "Sessão iniciada: a assinatura termina e o reembolso começa de imediato.",
    signedOut:
      "Sem sessão iniciada, a declaração conta a partir do envio e terminamos a assinatura manualmente. Para a terminar de imediato, inicie sessão primeiro.",
    name: "O seu nome",
    account: "E-mail da assinatura",
    receipt: "E-mail para receber a confirmação",
    statement: "Desisto do meu contrato de assinatura do Vega Sport.",
    letter:
      "Eu, {name}, desisto do meu contrato de assinatura do Vega Sport, feito com o endereço {account}.",
    confirm: "Confirmar a desistência",
    sending: "Enviando…",
    received:
      "A sua declaração está registada ({at}). A confirmação segue para {email}.",
    done: "A sua assinatura terminou.",
    refunded:
      "{amount} serão reembolsados no seu meio de pagamento no prazo de 5 a 10 dias.",
    late: "Os 14 dias parecem ter passado: a assinatura continua por agora. Verificamos a declaração e respondemos por e-mail. Para não voltar a ser cobrado, cancele em “Minha conta”.",
    byHand:
      "Terminamos a assinatura e reembolsamos no prazo máximo de 14 dias.",
    none: "Nenhuma assinatura ativa nesta conta. Verificamos manualmente e respondemos por e-mail.",
    failed: "Não foi possível enviar. Tente novamente dentro de instantes.",
    limited: "Demasiados envios. Tente novamente dentro de alguns minutos.",
    invalid: "Verifique o seu nome e os dois e-mails.",
    mail: [
      "Confirmação de receção da sua desistência",
      "Recebemos a sua declaração de desistência.",
      "Recebida em",
      "Esta mensagem confirma a receção da sua declaração. Guarde-a.",
    ],
  },
  de: {
    title: "Widerruf",
    meta: "Ein Vega-Sport-Abonnement innerhalb von 14 Tagen online und ohne Anmeldung widerrufen.",
    intro:
      "Sie können innerhalb von 14 Tagen nach Abschluss ohne Angabe von Gründen widerrufen. Das Abonnement endet dann sofort, der nicht genutzte Anteil wird erstattet. Probetage werden nie berechnet.",
    signedIn:
      "Sie sind angemeldet: Das Abonnement endet sofort und die Erstattung beginnt.",
    signedOut:
      "Ohne Anmeldung gilt Ihre Erklärung ab dem Absenden, und wir beenden das Abonnement von Hand. Für ein sofortiges Ende melden Sie sich zuerst an.",
    name: "Ihr Name",
    account: "E-Mail des Abonnements",
    receipt: "E-Mail für die Eingangsbestätigung",
    statement: "Ich widerrufe meinen Abonnementvertrag mit Vega Sport.",
    letter:
      "Ich, {name}, widerrufe meinen Abonnementvertrag mit Vega Sport, abgeschlossen mit der Adresse {account}.",
    confirm: "Widerruf bestätigen",
    sending: "Wird gesendet…",
    received:
      "Ihre Erklärung ist erfasst ({at}). Die Eingangsbestätigung geht an {email}.",
    done: "Ihr Abonnement ist beendet.",
    refunded:
      "{amount} werden innerhalb von 5 bis 10 Tagen auf Ihr Zahlungsmittel erstattet.",
    late: "Die 14 Tage scheinen abgelaufen: Ihr Abonnement läuft vorerst weiter. Wir prüfen Ihre Erklärung und antworten per E-Mail. Um weitere Abbuchungen zu vermeiden, kündigen Sie unter „Mein Konto“.",
    byHand:
      "Wir beenden das Abonnement und erstatten Ihnen den Betrag spätestens in 14 Tagen.",
    none: "Auf diesem Konto läuft kein Abonnement. Wir prüfen von Hand und antworten per E-Mail.",
    failed:
      "Das Senden ist fehlgeschlagen. Versuchen Sie es gleich noch einmal.",
    limited: "Zu viele Versuche. Versuchen Sie es in einigen Minuten erneut.",
    invalid: "Prüfen Sie Ihren Namen und beide E-Mail-Adressen.",
    mail: [
      "Eingangsbestätigung Ihres Widerrufs",
      "Wir haben Ihre Widerrufserklärung erhalten.",
      "Eingegangen am",
      "Diese Nachricht bestätigt den Eingang Ihrer Erklärung. Bitte bewahren Sie sie auf.",
    ],
  },
  nl: {
    title: "Herroeping",
    meta: "Een Vega Sport-abonnement binnen 14 dagen herroepen, online en zonder in te loggen.",
    intro:
      "Je kunt binnen 14 dagen na het afsluiten herroepen, zonder reden op te geven. Het abonnement stopt dan meteen en je krijgt het ongebruikte deel terug. Proefdagen worden nooit in rekening gebracht.",
    signedIn:
      "Je bent ingelogd: het abonnement stopt meteen en de terugbetaling begint.",
    signedOut:
      "Zonder in te loggen telt je verklaring vanaf het versturen en stoppen we het abonnement met de hand. Log eerst in om het meteen te stoppen.",
    name: "Je naam",
    account: "E-mailadres van het abonnement",
    receipt: "E-mailadres voor de ontvangstbevestiging",
    statement: "Ik herroep mijn abonnementsovereenkomst met Vega Sport.",
    letter:
      "Ik, {name}, herroep mijn abonnementsovereenkomst met Vega Sport, afgesloten met het adres {account}.",
    confirm: "Herroeping bevestigen",
    sending: "Versturen…",
    received:
      "Je verklaring is vastgelegd ({at}). De ontvangstbevestiging gaat naar {email}.",
    done: "Je abonnement is gestopt.",
    refunded:
      "{amount} wordt binnen 5 tot 10 dagen teruggestort op je betaalmiddel.",
    late: "De 14 dagen lijken voorbij: je abonnement loopt voorlopig door. We bekijken je verklaring en antwoorden per e-mail. Zeg op via ‘Mijn account’ om niet meer te betalen.",
    byHand:
      "We stoppen het abonnement en betalen je uiterlijk binnen 14 dagen terug.",
    none: "Er loopt geen abonnement op dit account. We kijken het na en antwoorden per e-mail.",
    failed: "Versturen is niet gelukt. Probeer het zo opnieuw.",
    limited: "Te veel pogingen. Probeer het over enkele minuten opnieuw.",
    invalid: "Controleer je naam en beide e-mailadressen.",
    mail: [
      "Ontvangstbevestiging van je herroeping",
      "We hebben je herroepingsverklaring ontvangen.",
      "Ontvangen op",
      "Dit bericht bevestigt de ontvangst van je verklaring. Bewaar het.",
    ],
  },
  it: {
    title: "Recesso",
    meta: "Recedere da un abbonamento Vega Sport entro 14 giorni, online e senza accedere.",
    intro:
      "Hai 14 giorni dalla sottoscrizione per recedere, senza dare motivazioni. L’abbonamento si ferma subito e la parte non usata viene rimborsata. I giorni di prova non sono mai addebitati.",
    signedIn:
      "Hai effettuato l’accesso: l’abbonamento si ferma e il rimborso parte subito.",
    signedOut:
      "Senza accesso, la tua dichiarazione vale dal momento dell’invio e fermiamo l’abbonamento a mano. Per fermarlo subito, accedi prima.",
    name: "Il tuo nome",
    account: "E-mail dell’abbonamento",
    receipt: "E-mail per la conferma di ricezione",
    statement: "Recedo dal mio contratto di abbonamento a Vega Sport.",
    letter:
      "Io, {name}, recedo dal mio contratto di abbonamento a Vega Sport, stipulato con l’indirizzo {account}.",
    confirm: "Conferma il recesso",
    sending: "Invio…",
    received:
      "La tua dichiarazione è registrata ({at}). La conferma di ricezione va a {email}.",
    done: "Il tuo abbonamento è fermato.",
    refunded:
      "{amount} ti saranno rimborsati sul metodo di pagamento entro 5-10 giorni.",
    late: "I 14 giorni sembrano passati: l’abbonamento per ora continua. Verifichiamo la tua dichiarazione e ti rispondiamo via e-mail. Per non ricevere altri addebiti, disdici da «Il mio account».",
    byHand:
      "Fermiamo l’abbonamento e ti rimborsiamo entro 14 giorni al massimo.",
    none: "Nessun abbonamento attivo su questo account. Verifichiamo a mano e ti rispondiamo via e-mail.",
    failed: "L’invio non è riuscito. Riprova tra un momento.",
    limited: "Troppi invii. Riprova tra qualche minuto.",
    invalid: "Controlla il nome e i due indirizzi e-mail.",
    mail: [
      "Conferma di ricezione del tuo recesso",
      "Abbiamo ricevuto la tua dichiarazione di recesso.",
      "Ricevuta il",
      "Questo messaggio conferma la ricezione della tua dichiarazione. Conservalo.",
    ],
  },
  ru: {
    title: "Отказ от договора",
    meta: "Отказ от подписки Vega Sport в течение 14 дней, онлайн и без входа в аккаунт.",
    intro:
      "В течение 14 дней после оформления можно отказаться от подписки без объяснения причин. Она сразу прекращается, а неиспользованная часть возвращается. Пробные дни никогда не оплачиваются.",
    signedIn:
      "Вы вошли в аккаунт: подписка прекратится сразу, и начнётся возврат.",
    signedOut:
      "Без входа заявление действует с момента отправки, а подписку мы остановим вручную. Чтобы остановить её сразу, сначала войдите.",
    name: "Ваше имя",
    account: "E-mail подписки",
    receipt: "E-mail для подтверждения получения",
    statement: "Я отказываюсь от договора подписки на Vega Sport.",
    letter:
      "Я, {name}, отказываюсь от договора подписки на Vega Sport, оформленного на адрес {account}.",
    confirm: "Подтвердить отказ",
    sending: "Отправка…",
    received:
      "Заявление принято ({at}). Подтверждение отправляется на {email}.",
    done: "Подписка прекращена.",
    refunded: "{amount} вернутся на ваш способ оплаты в течение 5–10 дней.",
    late: "Похоже, 14 дней уже прошли: подписка пока продолжается. Мы проверим заявление и ответим по e-mail. Чтобы больше не платить, отмените подписку в разделе «Мой аккаунт».",
    byHand:
      "Мы остановим подписку и вернём деньги не позднее чем через 14 дней.",
    none: "На этом аккаунте нет действующей подписки. Мы проверим вручную и ответим по e-mail.",
    failed: "Не удалось отправить. Попробуйте ещё раз чуть позже.",
    limited: "Слишком много попыток. Попробуйте через несколько минут.",
    invalid: "Проверьте имя и оба адреса e-mail.",
    mail: [
      "Подтверждение получения вашего отказа",
      "Мы получили ваше заявление об отказе от договора.",
      "Получено",
      "Это сообщение подтверждает получение вашего заявления. Сохраните его.",
    ],
  },
};

const languageOf = (lang) => normalizeLanguage(lang) || DEFAULT_LANGUAGE;
export const orderCopy = (lang) => ORDER[languageOf(lang)] || ORDER.fr;
export const withdrawalCopy = (lang) =>
  WITHDRAWAL[languageOf(lang)] || WITHDRAWAL.fr;
