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
      "Le paiement a lieu chaque mois ; un e-mail vous rappelle votre abonnement tous les 6 mois, 7 jours avant.",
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
    atEnd: "Prend effet à la fin de la période en cours.",
    month: "Passer au mois",
    year: "Passer à l’année",
    trialUsed:
      "Les jours gratuits ont déjà servi avec cette adresse e-mail : le paiement se fait aujourd’hui.",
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
      "You pay every month; every 6 months, an email reminds you of your subscription 7 days before.",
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
    atEnd: "Takes effect at the end of the current period.",
    month: "Switch to monthly",
    year: "Switch to yearly",
    trialUsed:
      "The free days were already used with this email address: you pay today.",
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
      "El pago es mensual; cada 6 meses, un correo te recuerda tu suscripción 7 días antes.",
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
    atEnd: "Se aplica al final del periodo en curso.",
    month: "Pasar al pago mensual",
    year: "Pasar al pago anual",
    trialUsed:
      "Los días gratis ya se usaron con este correo: el pago se hace hoy.",
  },
  pt: {
    trialMonth: "Grátis até {date}. Nesse dia {price}, depois todos os meses.",
    trialYear: "Grátis até {date}. Nesse dia {price}, depois todos os anos.",
    nowMonth: "{price} hoje, depois todos os meses.",
    nowYear: "{price} hoje, depois todos os anos.",
    tax: "Impostos incluídos. Renovação automática até você cancelar, sem fidelidade.",
    cancel:
      "Cancele quando quiser em “Minha conta”, com “Gerenciar minha assinatura”. O acesso continua até o fim do período pago.",
    withdraw: "14 dias para desistir: você paga apenas a parte já utilizada.",
    withdrawTrial:
      "14 dias para desistir: você paga apenas a parte já utilizada, nunca os dias grátis.",
    how: "Como fazer",
    reminderTrial: "Um e-mail avisa 3 dias antes do fim dos dias grátis.",
    reminderMonth:
      "O pagamento é mensal; a cada 6 meses, um e-mail lembra sua assinatura 7 dias antes.",
    reminderYear: "Um lembrete por e-mail 35 dias antes de cada renovação.",
    change: "Uma mudança de preço é anunciada por e-mail 30 dias antes.",
    payTrial: "Começar o teste, pagamento em {date}",
    pay: "Assinar e pagar",
    leaving: "Abrindo a página de pagamento…",
    back: "Cancelar",
    thanks: "Obrigado. Seu plano abre em alguns segundos.",
    opened: "{plan} está aberto na sua conta.",
    slow: "Seu plano ainda não abriu. Tente em um minuto: você não pagará duas vezes.",
    signIn: "Entre na sua conta para ver seu plano.",
    first: "Primeiro pagamento em {date}.",
    resume: "Voltar à página",
    endsTrial: "Encerra o teste grátis: o pagamento começa hoje.",
    atEnd: "Vale a partir do fim do período atual.",
    month: "Passar para o mensal",
    year: "Passar para o anual",
    trialUsed:
      "Os dias grátis já foram usados com este e-mail: o pagamento é feito hoje.",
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
      "14 Tage Widerrufsrecht: Du zahlst nur den bereits genutzten Anteil.",
    withdrawTrial:
      "14 Tage Widerrufsrecht: Du zahlst nur den bereits genutzten Anteil, nie die kostenlosen Tage.",
    how: "So geht es",
    reminderTrial:
      "Eine E-Mail erinnert dich 3 Tage vor dem Ende der kostenlosen Tage.",
    reminderMonth:
      "Du zahlst jeden Monat; alle 6 Monate erinnert dich eine E-Mail 7 Tage vorher an dein Abo.",
    reminderYear: "Eine Erinnerung per E-Mail 35 Tage vor jeder Verlängerung.",
    change: "Eine Preisänderung wird 30 Tage vorher per E-Mail angekündigt.",
    payTrial: "Probezeit starten, Zahlung am {date}",
    pay: "Zahlungspflichtig abonnieren",
    leaving: "Zahlungsseite wird geöffnet…",
    back: "Abbrechen",
    thanks: "Danke. Dein Tarif öffnet sich in wenigen Sekunden.",
    opened: "{plan} ist in deinem Konto freigeschaltet.",
    slow: "Dein Tarif ist noch nicht offen. Versuche es in einer Minute erneut: Du zahlst nicht zweimal.",
    signIn: "Melde dich an, um deinen Tarif zu sehen.",
    first: "Erste Zahlung am {date}.",
    resume: "Zurück zur Seite",
    endsTrial: "Beendet die Testphase: Die Zahlung beginnt heute.",
    atEnd: "Gilt ab dem Ende des laufenden Zeitraums.",
    month: "Zu monatlich wechseln",
    year: "Zu jährlich wechseln",
    trialUsed:
      "Die kostenlosen Tage wurden mit dieser E-Mail-Adresse schon genutzt: Du zahlst heute.",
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
      "Je betaalt elke maand; elke 6 maanden herinnert een e-mail je 7 dagen vooraf aan je abonnement.",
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
    atEnd: "Gaat in aan het einde van de lopende periode.",
    month: "Naar maandelijks",
    year: "Naar jaarlijks",
    trialUsed:
      "De gratis dagen zijn al gebruikt met dit e-mailadres: je betaalt vandaag.",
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
      "Il pagamento è mensile; ogni 6 mesi un’e-mail ti ricorda l’abbonamento 7 giorni prima.",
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
    atEnd: "Ha effetto alla fine del periodo in corso.",
    month: "Passa al mensile",
    year: "Passa all’annuale",
    trialUsed:
      "I giorni gratuiti sono già stati usati con questo indirizzo e-mail: il pagamento avviene oggi.",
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
      "Оплата ежемесячная; раз в 6 месяцев письмо напомнит о подписке за 7 дней.",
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
    atEnd: "Вступит в силу в конце текущего периода.",
    month: "Перейти на месяц",
    year: "Перейти на год",
    trialUsed:
      "Бесплатные дни уже использованы с этим адресом e-mail: оплата сегодня.",
  },
};

const WITHDRAWAL = {
  fr: {
    title: "Rétractation",
    meta: "Renoncer à un abonnement Agonetic Sport dans les 14 jours, en ligne et sans connexion.",
    intro:
      "Vous avez 14 jours après votre souscription pour renoncer à votre abonnement, sans donner de raison. Il s’arrête alors tout de suite et vous êtes remboursé de la part non utilisée. Les jours d’essai ne sont jamais facturés.",
    signedIn:
      "Vous êtes connecté. Dans les 14 jours, l’abonnement s’arrête dès que vous confirmez et la part non utilisée vous est remboursée.",
    signedOut:
      "Sans connexion, votre déclaration compte dès son envoi et nous la vérifions à la main. Pour un arrêt immédiat, connectez-vous d’abord.",
    name: "Votre nom",
    account: "E-mail de l’abonnement",
    receipt: "E-mail où recevoir l’accusé de réception",
    statement: "Je renonce à mon contrat d’abonnement à Agonetic Sport.",
    letter:
      "Moi, {name}, je renonce à mon contrat d’abonnement à Agonetic Sport, souscrit avec l’adresse {account}.",
    confirm: "Confirmer la rétractation",
    sending: "Envoi…",
    received:
      "Votre déclaration est enregistrée ({at}). L’accusé de réception part à {email}.",
    done: "Votre abonnement est arrêté.",
    refunded:
      "{amount} vous sont remboursés sur votre moyen de paiement, sous 5 à 10 jours.",
    late: "Le délai de 14 jours semble passé : votre abonnement continue pour l’instant. Nous vérifions votre déclaration et vous répondons par e-mail. Pour ne plus être prélevé, résiliez depuis « Mon compte ».",
    byHand:
      "Nous vérifions que cet abonnement est le vôtre et que vous êtes dans les 14 jours. Nous l’arrêtons alors et vous remboursons la part non utilisée, au plus tard 14 jours après cette déclaration.",
    none: "Aucun abonnement en cours sur ce compte. Nous vérifions à la main et vous répondons par e-mail.",
    failed: "L’envoi n’a pas abouti. Réessayez dans un instant.",
    limited: "Trop d’envois. Réessayez dans quelques minutes.",
    invalid: "À corriger : ce qui est marqué en rouge.",
    mail: [
      "Accusé de réception de votre rétractation",
      "Nous avons bien reçu votre déclaration de rétractation.",
      "Reçue le",
      "Ce message confirme la réception de votre déclaration. Conservez-le.",
    ],
    nothing: "Vous êtes connecté. Aucun abonnement en cours sur ce compte.",
    other:
      "Ce n’est pas l’adresse de votre compte ({email}). Pour un arrêt immédiat, remettez celle de votre compte ; sinon nous vérifions votre déclaration à la main.",
    free: "Rien ne vous a été prélevé.",
    again: "Votre abonnement est déjà arrêté.",
    noReceipt:
      "L’accusé de réception n’a pas pu partir. Gardez une copie de cette page : déclaration reçue le {at}.",
  },
  en: {
    title: "Withdrawal",
    meta: "Withdraw from an Agonetic Sport subscription within 14 days, online and without signing in.",
    intro:
      "You have 14 days after subscribing to withdraw, without giving a reason. The subscription then stops at once and the unused part is refunded. Trial days are never charged.",
    signedIn:
      "You are signed in. Within the 14 days, the subscription stops as soon as you confirm and the unused part is refunded.",
    signedOut:
      "Without signing in, your statement counts from the moment you send it and we check it by hand. To stop the subscription at once, sign in first.",
    name: "Your name",
    account: "Email of the subscription",
    receipt: "Email for the acknowledgement",
    statement: "I withdraw from my Agonetic Sport subscription contract.",
    letter:
      "I, {name}, withdraw from my Agonetic Sport subscription contract, taken out with the address {account}.",
    confirm: "Confirm withdrawal",
    sending: "Sending…",
    received:
      "Your statement is recorded ({at}). The acknowledgement is on its way to {email}.",
    done: "Your subscription is stopped.",
    refunded:
      "{amount} will be refunded to your payment method within 5 to 10 days.",
    late: "The 14 days seem to be over: your subscription goes on for now. We are checking your statement and will answer by email. To stop being charged, cancel in “My account”.",
    byHand:
      "We check that this subscription is yours and that you are within the 14 days. We then stop it and refund the unused part, within 14 days of this statement at the latest.",
    none: "There is no running subscription on this account. We will check by hand and answer by email.",
    failed: "It could not be sent. Try again in a moment.",
    limited: "Too many attempts. Try again in a few minutes.",
    invalid: "To correct: what is marked in red.",
    mail: [
      "Acknowledgement of your withdrawal",
      "We have received your withdrawal statement.",
      "Received on",
      "This message confirms that we received your statement. Please keep it.",
    ],
    nothing:
      "You are signed in. There is no running subscription on this account.",
    other:
      "This is not the address of your account ({email}). To stop at once, put back the address of your account; otherwise we check your statement by hand.",
    free: "You were not charged anything.",
    again: "Your subscription is already stopped.",
    noReceipt:
      "The acknowledgement could not be sent. Keep a copy of this page: statement received on {at}.",
  },
  es: {
    title: "Desistimiento",
    meta: "Desistir de una suscripción a Agonetic Sport en 14 días, en línea y sin iniciar sesión.",
    intro:
      "Tienes 14 días desde la suscripción para desistir, sin dar ningún motivo. La suscripción se detiene de inmediato y se te devuelve la parte no utilizada. Los días de prueba nunca se cobran.",
    signedIn:
      "Has iniciado sesión. Dentro de los 14 días, la suscripción se detiene en cuanto confirmas y se te devuelve la parte no utilizada.",
    signedOut:
      "Sin iniciar sesión, tu declaración cuenta desde el envío y la revisamos a mano. Para detener la suscripción al momento, inicia sesión primero.",
    name: "Tu nombre",
    account: "Correo de la suscripción",
    receipt: "Correo para el acuse de recibo",
    statement: "Desisto de mi contrato de suscripción a Agonetic Sport.",
    letter:
      "Yo, {name}, desisto de mi contrato de suscripción a Agonetic Sport, hecho con la dirección {account}.",
    confirm: "Confirmar el desistimiento",
    sending: "Enviando…",
    received:
      "Tu declaración está registrada ({at}). El acuse de recibo se envía a {email}.",
    done: "Tu suscripción está detenida.",
    refunded:
      "Te devolvemos {amount} en tu medio de pago, en un plazo de 5 a 10 días.",
    late: "Parece que los 14 días han pasado: tu suscripción continúa por ahora. Revisamos tu declaración y te respondemos por correo. Para que no se te cobre más, cancela en «Mi cuenta».",
    byHand:
      "Comprobamos que esta suscripción es tuya y que estás dentro de los 14 días. Entonces la detenemos y te devolvemos la parte no utilizada, como máximo 14 días después de esta declaración.",
    none: "No hay ninguna suscripción activa en esta cuenta. Lo revisamos a mano y te respondemos por correo.",
    failed: "No se ha podido enviar. Inténtalo de nuevo en un momento.",
    limited: "Demasiados envíos. Inténtalo en unos minutos.",
    invalid: "Por corregir: lo marcado en rojo.",
    mail: [
      "Acuse de recibo de tu desistimiento",
      "Hemos recibido tu declaración de desistimiento.",
      "Recibida el",
      "Este mensaje confirma la recepción de tu declaración. Guárdalo.",
    ],
    nothing:
      "Has iniciado sesión. No hay ninguna suscripción activa en esta cuenta.",
    other:
      "No es la dirección de tu cuenta ({email}). Para detenerla al momento, vuelve a poner la de tu cuenta; si no, revisamos tu declaración a mano.",
    free: "No se te ha cobrado nada.",
    again: "Tu suscripción ya está detenida.",
    noReceipt:
      "No se ha podido enviar el acuse de recibo. Guarda una copia de esta página: declaración recibida el {at}.",
  },
  pt: {
    title: "Desistência",
    meta: "Desistir de uma assinatura do Agonetic Sport em 14 dias, on-line e sem entrar na conta.",
    intro:
      "Você tem 14 dias após a assinatura para desistir, sem dar motivo. A assinatura termina na hora e a parte não utilizada é reembolsada. Os dias de teste nunca são cobrados.",
    signedIn:
      "Você está conectado. Dentro dos 14 dias, a assinatura termina assim que você confirmar e a parte não utilizada é reembolsada.",
    signedOut:
      "Sem entrar na conta, sua declaração vale a partir do envio e nós a verificamos manualmente. Para encerrar de imediato, entre na conta primeiro.",
    name: "Seu nome",
    account: "E-mail da assinatura",
    receipt: "E-mail para receber a confirmação",
    statement: "Desisto do meu contrato de assinatura do Agonetic Sport.",
    letter:
      "Eu, {name}, desisto do meu contrato de assinatura do Agonetic Sport, feito com o endereço {account}.",
    confirm: "Confirmar a desistência",
    sending: "Enviando…",
    received:
      "Sua declaração está registrada ({at}). A confirmação vai para {email}.",
    done: "Sua assinatura foi encerrada.",
    refunded:
      "{amount} serão reembolsados na sua forma de pagamento em 5 a 10 dias.",
    late: "Os 14 dias parecem ter passado: sua assinatura continua por enquanto. Verificamos sua declaração e respondemos por e-mail. Para não ser mais cobrado, cancele em “Minha conta”.",
    byHand:
      "Verificamos se esta assinatura é sua e se você está dentro dos 14 dias. Então a encerramos e reembolsamos a parte não utilizada, no máximo 14 dias após esta declaração.",
    none: "Nenhuma assinatura ativa nesta conta. Verificamos manualmente e respondemos por e-mail.",
    failed: "Não foi possível enviar. Tente novamente em instantes.",
    limited: "Muitos envios. Tente novamente em alguns minutos.",
    invalid: "Para corrigir: o que está marcado em vermelho.",
    mail: [
      "Confirmação de recebimento da sua desistência",
      "Recebemos sua declaração de desistência.",
      "Recebida em",
      "Esta mensagem confirma o recebimento da sua declaração. Guarde-a.",
    ],
    nothing: "Você está conectado. Nenhuma assinatura ativa nesta conta.",
    other:
      "Este não é o endereço da sua conta ({email}). Para encerrar de imediato, use o da sua conta; senão, verificamos sua declaração manualmente.",
    free: "Nada foi cobrado de você.",
    again: "Sua assinatura já foi encerrada.",
    noReceipt:
      "A confirmação não pôde ser enviada. Guarde uma cópia desta página: declaração recebida em {at}.",
  },
  de: {
    title: "Widerruf",
    meta: "Ein Agonetic-Sport-Abonnement innerhalb von 14 Tagen online und ohne Anmeldung widerrufen.",
    intro:
      "Du kannst innerhalb von 14 Tagen nach Abschluss ohne Angabe von Gründen widerrufen. Das Abo endet dann sofort, der nicht genutzte Anteil wird erstattet. Probetage werden nie berechnet.",
    signedIn:
      "Du bist angemeldet. Innerhalb der 14 Tage endet das Abo, sobald du bestätigst, und der nicht genutzte Anteil wird erstattet.",
    signedOut:
      "Ohne Anmeldung gilt deine Erklärung ab dem Absenden, und wir prüfen sie von Hand. Für ein sofortiges Ende melde dich zuerst an.",
    name: "Dein Name",
    account: "E-Mail des Abonnements",
    receipt: "E-Mail für die Eingangsbestätigung",
    statement: "Ich widerrufe meinen Abonnementvertrag mit Agonetic Sport.",
    letter:
      "Ich, {name}, widerrufe meinen Abonnementvertrag mit Agonetic Sport, abgeschlossen mit der Adresse {account}.",
    confirm: "Widerruf bestätigen",
    sending: "Wird gesendet…",
    received:
      "Deine Erklärung ist erfasst ({at}). Die Eingangsbestätigung geht an {email}.",
    done: "Dein Abo ist beendet.",
    refunded:
      "{amount} werden innerhalb von 5 bis 10 Tagen auf dein Zahlungsmittel erstattet.",
    late: "Die 14 Tage scheinen abgelaufen: Dein Abo läuft vorerst weiter. Wir prüfen deine Erklärung und antworten per E-Mail. Um weitere Abbuchungen zu vermeiden, kündige unter „Mein Konto“.",
    byHand:
      "Wir prüfen, ob dieses Abo dir gehört und ob du innerhalb der 14 Tage bist. Dann beenden wir es und erstatten den nicht genutzten Anteil, spätestens 14 Tage nach dieser Erklärung.",
    none: "Auf diesem Konto läuft kein Abonnement. Wir prüfen von Hand und antworten per E-Mail.",
    failed: "Das Senden ist fehlgeschlagen. Versuche es gleich noch einmal.",
    limited: "Zu viele Versuche. Versuche es in einigen Minuten erneut.",
    invalid: "Bitte korrigiere, was rot markiert ist.",
    mail: [
      "Eingangsbestätigung deines Widerrufs",
      "Wir haben deine Widerrufserklärung erhalten.",
      "Eingegangen am",
      "Diese Nachricht bestätigt den Eingang deiner Erklärung. Bitte bewahre sie auf.",
    ],
    nothing: "Du bist angemeldet. Auf diesem Konto läuft kein Abo.",
    other:
      "Das ist nicht die Adresse deines Kontos ({email}). Für ein sofortiges Ende trage die Adresse deines Kontos ein; sonst prüfen wir deine Erklärung von Hand.",
    free: "Dir wurde nichts berechnet.",
    again: "Dein Abo ist bereits beendet.",
    noReceipt:
      "Die Eingangsbestätigung konnte nicht gesendet werden. Bewahre eine Kopie dieser Seite auf: Erklärung eingegangen am {at}.",
  },
  nl: {
    title: "Herroeping",
    meta: "Een Agonetic Sport-abonnement binnen 14 dagen herroepen, online en zonder in te loggen.",
    intro:
      "Je kunt binnen 14 dagen na het afsluiten herroepen, zonder reden op te geven. Het abonnement stopt dan meteen en je krijgt het ongebruikte deel terug. Proefdagen worden nooit in rekening gebracht.",
    signedIn:
      "Je bent ingelogd. Binnen de 14 dagen stopt het abonnement zodra je bevestigt en krijg je het ongebruikte deel terug.",
    signedOut:
      "Zonder in te loggen telt je verklaring vanaf het versturen en bekijken we haar met de hand. Log eerst in om het abonnement meteen te stoppen.",
    name: "Je naam",
    account: "E-mailadres van het abonnement",
    receipt: "E-mailadres voor de ontvangstbevestiging",
    statement: "Ik herroep mijn abonnementsovereenkomst met Agonetic Sport.",
    letter:
      "Ik, {name}, herroep mijn abonnementsovereenkomst met Agonetic Sport, afgesloten met het adres {account}.",
    confirm: "Herroeping bevestigen",
    sending: "Versturen…",
    received:
      "Je verklaring is vastgelegd ({at}). De ontvangstbevestiging gaat naar {email}.",
    done: "Je abonnement is gestopt.",
    refunded:
      "{amount} wordt binnen 5 tot 10 dagen teruggestort op je betaalmiddel.",
    late: "De 14 dagen lijken voorbij: je abonnement loopt voorlopig door. We bekijken je verklaring en antwoorden per e-mail. Zeg op via ‘Mijn account’ om niet meer te betalen.",
    byHand:
      "We gaan na of dit abonnement van jou is en of je binnen de 14 dagen bent. Dan stoppen we het en betalen we het ongebruikte deel terug, uiterlijk 14 dagen na deze verklaring.",
    none: "Er loopt geen abonnement op dit account. We kijken het na en antwoorden per e-mail.",
    failed: "Versturen is niet gelukt. Probeer het zo opnieuw.",
    limited: "Te veel pogingen. Probeer het over enkele minuten opnieuw.",
    invalid: "Verbeter wat rood is gemarkeerd.",
    mail: [
      "Ontvangstbevestiging van je herroeping",
      "We hebben je herroepingsverklaring ontvangen.",
      "Ontvangen op",
      "Dit bericht bevestigt de ontvangst van je verklaring. Bewaar het.",
    ],
    nothing: "Je bent ingelogd. Er loopt geen abonnement op dit account.",
    other:
      "Dit is niet het adres van je account ({email}). Vul het adres van je account in om meteen te stoppen; anders bekijken we je verklaring met de hand.",
    free: "Er is niets bij je afgeschreven.",
    again: "Je abonnement is al gestopt.",
    noReceipt:
      "De ontvangstbevestiging kon niet worden verstuurd. Bewaar een kopie van deze pagina: verklaring ontvangen op {at}.",
  },
  it: {
    title: "Recesso",
    meta: "Recedere da un abbonamento Agonetic Sport entro 14 giorni, online e senza accedere.",
    intro:
      "Hai 14 giorni dalla sottoscrizione per recedere, senza dare motivazioni. L’abbonamento si ferma subito e la parte non usata viene rimborsata. I giorni di prova non sono mai addebitati.",
    signedIn:
      "Hai effettuato l’accesso. Entro i 14 giorni, l’abbonamento si ferma appena confermi e la parte non usata ti viene rimborsata.",
    signedOut:
      "Senza accesso, la tua dichiarazione vale dal momento dell’invio e la verifichiamo a mano. Per fermare subito l’abbonamento, accedi prima.",
    name: "Il tuo nome",
    account: "E-mail dell’abbonamento",
    receipt: "E-mail per la conferma di ricezione",
    statement: "Recedo dal mio contratto di abbonamento ad Agonetic Sport.",
    letter:
      "Io, {name}, recedo dal mio contratto di abbonamento ad Agonetic Sport, stipulato con l’indirizzo {account}.",
    confirm: "Conferma il recesso",
    sending: "Invio…",
    received:
      "La tua dichiarazione è registrata ({at}). La conferma di ricezione va a {email}.",
    done: "Il tuo abbonamento è fermato.",
    refunded:
      "{amount} ti saranno rimborsati sul metodo di pagamento entro 5-10 giorni.",
    late: "I 14 giorni sembrano passati: l’abbonamento per ora continua. Verifichiamo la tua dichiarazione e ti rispondiamo via e-mail. Per non ricevere altri addebiti, disdici da «Il mio account».",
    byHand:
      "Verifichiamo che l’abbonamento sia tuo e che tu sia entro i 14 giorni. Allora lo fermiamo e ti rimborsiamo la parte non usata, al più tardi 14 giorni dopo questa dichiarazione.",
    none: "Nessun abbonamento attivo su questo account. Verifichiamo a mano e ti rispondiamo via e-mail.",
    failed: "L’invio non è riuscito. Riprova tra un momento.",
    limited: "Troppi invii. Riprova tra qualche minuto.",
    invalid: "Da correggere: ciò che è segnato in rosso.",
    mail: [
      "Conferma di ricezione del tuo recesso",
      "Abbiamo ricevuto la tua dichiarazione di recesso.",
      "Ricevuta il",
      "Questo messaggio conferma la ricezione della tua dichiarazione. Conservalo.",
    ],
    nothing:
      "Hai effettuato l’accesso. Nessun abbonamento attivo su questo account.",
    other:
      "Non è l’indirizzo del tuo account ({email}). Per fermarlo subito, rimetti quello del tuo account; altrimenti verifichiamo la dichiarazione a mano.",
    free: "Non ti è stato addebitato nulla.",
    again: "Il tuo abbonamento è già fermato.",
    noReceipt:
      "Non è stato possibile inviare la conferma di ricezione. Conserva una copia di questa pagina: dichiarazione ricevuta il {at}.",
  },
  ru: {
    title: "Отказ от договора",
    meta: "Отказ от подписки Agonetic Sport в течение 14 дней, онлайн и без входа в аккаунт.",
    intro:
      "В течение 14 дней после оформления можно отказаться от подписки без объяснения причин. Она сразу прекращается, а неиспользованная часть возвращается. Пробные дни никогда не оплачиваются.",
    signedIn:
      "Вы вошли в аккаунт. В течение 14 дней подписка прекратится сразу после подтверждения, а неиспользованная часть вернётся.",
    signedOut:
      "Без входа заявление действует с момента отправки, и мы проверяем его вручную. Чтобы остановить подписку сразу, сначала войдите.",
    name: "Ваше имя",
    account: "E-mail подписки",
    receipt: "E-mail для подтверждения получения",
    statement: "Я отказываюсь от договора подписки на Agonetic Sport.",
    letter:
      "Я, {name}, отказываюсь от договора подписки на Agonetic Sport, оформленного на адрес {account}.",
    confirm: "Подтвердить отказ",
    sending: "Отправка…",
    received:
      "Заявление принято ({at}). Подтверждение отправляется на {email}.",
    done: "Подписка прекращена.",
    refunded: "{amount} вернутся на ваш способ оплаты в течение 5–10 дней.",
    late: "Похоже, 14 дней уже прошли: подписка пока продолжается. Мы проверим заявление и ответим по e-mail. Чтобы больше не платить, отмените подписку в разделе «Мой аккаунт».",
    byHand:
      "Мы проверим, что подписка ваша и что 14 дней не прошли. Тогда мы её остановим и вернём неиспользованную часть не позднее чем через 14 дней после этого заявления.",
    none: "На этом аккаунте нет действующей подписки. Мы проверим вручную и ответим по e-mail.",
    failed: "Не удалось отправить. Попробуйте ещё раз чуть позже.",
    limited: "Слишком много попыток. Попробуйте через несколько минут.",
    invalid: "Исправьте то, что отмечено красным.",
    mail: [
      "Подтверждение получения вашего отказа",
      "Мы получили ваше заявление об отказе от договора.",
      "Получено",
      "Это сообщение подтверждает получение вашего заявления. Сохраните его.",
    ],
    nothing: "Вы вошли в аккаунт. На этом аккаунте нет действующей подписки.",
    other:
      "Это не адрес вашего аккаунта ({email}). Чтобы остановить подписку сразу, укажите адрес аккаунта; иначе мы проверим заявление вручную.",
    free: "С вас ничего не списали.",
    again: "Подписка уже прекращена.",
    noReceipt:
      "Не удалось отправить подтверждение. Сохраните копию этой страницы: заявление получено {at}.",
  },
};

const languageOf = (lang) => normalizeLanguage(lang) || DEFAULT_LANGUAGE;
export const orderCopy = (lang) => ORDER[languageOf(lang)] || ORDER.fr;
export const withdrawalCopy = (lang) =>
  WITHDRAWAL[languageOf(lang)] || WITHDRAWAL.fr;
