'use client';

import { PageHeader } from '@/components/layout/PageHeader';
import { ScrollablePageLayout } from '@/components/layout/ScrollablePageLayout';
import { PageContent } from '@/components/layout/PageContent';
import { ContentSection } from '@/components/layout/ContentSection';
import { LanguageSwitcher } from '@/components/ui/LanguageSwitcher';
import { useLanguage } from '@/providers/LanguageProvider';
import { cn } from '@/lib/utils';
import { useBackOrFallback } from '@/hooks/useBackOrFallback';
import { LEGAL_ADDRESS_LINE, LEGAL_OPERATOR } from '@/config/legalOperator';
import { ltr } from '@/utils/bidi';

export function PrivacyPolicyContent() {
  const goBack = useBackOrFallback('/');
  const { language } = useLanguage();

  // Helper function to render bullet-point lists as semantic HTML
  const renderList = (listText: string) => {
    return listText
      .split('\n')
      .filter((item) => item.trim())
      .map((item, index) => (
        <li key={index} className="leading-6 text-content">
          {item.replace(/^•\s*/, '').trim()}
        </li>
      ));
  };

  const { name, email, phone } = LEGAL_OPERATOR;

  // Privacy Policy content in all languages
  const content: Record<string, Record<string, string>> = {
    en: {
      title: 'Privacy Policy',
      lastUpdated: 'Last updated: January 2027',
      intro:
        'This policy explains in plain language which personal data Ummah Flow processes, why, where it goes and which rights you have under the EU General Data Protection Regulation (GDPR).',

      dataController: 'Who is responsible',
      dataControllerText: `The controller is ${name}, ${LEGAL_ADDRESS_LINE}, Germany. ${name} runs Ummah Flow as a private individual. Email: ${email}, phone: ${phone}.`,

      dataCollection: 'What data we process',
      dataCollectionText: 'We process:',
      dataCollectionList:
        '• Account data: email address and name\n• Content you add: listings, recommendations, bookmarks and photos\n• Language and city preferences\n• Location searches: the city or address you type\n• Technical data: IP address, browser type and time of each request (for security and to run the service)\n• Listing reports: if you are signed in, your email is confirmed and your account is at least 7 days old, you can report a listing. We store your account, the listing, the reason and your note, use them only to moderate listings (legitimate interest, Art. 6(1)(f) GDPR), and delete them 6 months after the report is closed',

      legalBasis: 'Legal basis',
      legalBasisText: 'We rely on these legal bases under Art. 6(1) GDPR:',
      legalBasisList:
        '• (b) Contract: to run your account and provide the service\n• (f) Legitimate interest: security, abuse prevention, a stable service, maps and cookieless visitor statistics\n• (c) Legal obligation: where the law requires us to keep or disclose data\n• (a) Consent: where we ask for it; you can withdraw it at any time',

      dataProcessing: 'Why we process your data',
      dataProcessingText: 'We use your data to:',
      dataProcessingList:
        '• Provide and maintain the service\n• Log you in and keep your account secure\n• Show the app in your language and for your city\n• Send emails you need, such as sign-up confirmation and password reset\n• Keep backups so the service stays available and secure and can be restored after errors (legitimate interest, Art. 6(1)(f) GDPR)\n• Meet legal obligations',

      thirdParty: 'Service providers and where your data goes',
      thirdPartyText:
        'We use the following providers. They process data on our behalf under a data processing agreement, except the map services, which your browser contacts directly.',
      thirdPartyList:
        '• Supabase (database, login, file storage): Supabase, Inc., USA. Your data is stored in the EU (Frankfurt, Germany). Supabase staff or sub-processors outside the EU may access it; these transfers rely on Standard Contractual Clauses (SCCs). Supabase must tell us about a data breach within 48 hours. Legal basis: Art. 6(1)(b) GDPR.\n' +
        '• Hetzner Cloud (servers): Hetzner Online GmbH, Germany. Our application servers are in Germany, and our backups are stored on our server in Nuremberg, Germany. Legal basis: Art. 6(1)(f) GDPR.\n' +
        '• Resend (email): a US company that sends sign-up, login and service emails. Emails are sent through Ireland, but Resend stores email metadata, logs and API records in the United States. Transfers rely on the EU-US Data Privacy Framework (DPF) and Standard Contractual Clauses (SCCs). Open and click tracking is off. Legal basis: Art. 6(1)(b) GDPR.\n' +
        '• Cloudflare (content delivery, DNS, protection against attacks): Cloudflare, Inc., USA. Every request to Ummah Flow passes through Cloudflare, which sees your IP address and request data. Data can be processed in the USA and other countries; there is no EU-only commitment. Transfers rely on the EU-US Data Privacy Framework (DPF), with Standard Contractual Clauses (SCCs) as a fallback. Legal basis: Art. 6(1)(f) GDPR.\n' +
        "• Plausible (visitor statistics): Plausible Insights OÜ, Estonia (EU), or our own Plausible installation. Plausible sets no cookies, stores no IP addresses and builds no user profiles. It counts anonymous totals: visits to our pages, how often certain buttons are pressed (the call, website and Instagram buttons on a provider, and the sign-up buttons on the start page), and how often a provider profile is completed. Each count is recorded with the page it happened on and, where relevant, the type or position of the button, the provider's city, or whether a phone number or website was given. None of this is linked to a person. Legal basis: Art. 6(1)(f) GDPR.\n" +
        '• OpenStreetMap maps (tile.openstreetmap.de, run by FOSSGIS e.V., Germany): your browser loads map images directly from this server, which receives your IP address. Legal basis: Art. 6(1)(f) GDPR.\n' +
        '• OpenStreetMap search (nominatim.openstreetmap.org, run by the OpenStreetMap Foundation, UK): when you search for an address or city, your browser sends your IP address and the text you type to this server. The UK has an EU adequacy decision. Legal basis: Art. 6(1)(f) GDPR.\n' +
        "• Push notifications (optional): if you allow notifications, your browser creates a push address that we store with your account, together with your browser's user agent (browser name and version), platform and browser language. Messages are delivered through your browser maker's push service (for example Google, Mozilla or Apple), which can process the push address in the USA; Google and Apple are certified under the EU-US Data Privacy Framework (DPF). You can turn notifications off at any time in your browser. Legal basis: consent, Art. 6(1)(a) GDPR.",

      userRights: 'Your rights',
      userRightsText: 'You have the right to:',
      userRightsList:
        '• Access your data (Art. 15 GDPR)\n• Correct inaccurate data (Art. 16 GDPR)\n• Have your data deleted (Art. 17 GDPR)\n• Restrict processing (Art. 18 GDPR)\n• Receive your data in a machine-readable format (Art. 20 GDPR)\n• Object to processing based on legitimate interest (Art. 21 GDPR)\n• Withdraw consent at any time, with effect for the future\n• Complain to a data protection authority, for example the LfDI Baden-Württemberg (State Commissioner for Data Protection and Freedom of Information)',
      userRightsExport: 'You can download your data from your profile settings.',

      dataRetention: 'How long we keep data',
      dataRetentionText: 'We keep your data:',
      dataRetentionList:
        '• Account data and your content: as long as your account exists\n• After you delete your account: removed from the live database at once\n• Consent records: as long as we need them to prove consent\n• Data the law requires us to keep: until the legal retention period ends\n• Backups: every night we back up the database and the photos of listed businesses and initiatives to our own server at Hetzner in Nuremberg, Germany, and may also copy them to a device we control. We normally keep each backup for 14 days, then delete it. If a nightly backup fails, older backups are kept until the next successful run, so they can stay longer\n• Encryption: database backups are encrypted before they are saved. The key to decrypt them is kept separately from the server and is never stored on it\n• Deleted data in backups: after you delete your account or ask us to delete data, it leaves the live database at once. It disappears from backups once the last backup that contains it is deleted, normally after 14 days. Photos removed from the service normally stay in the backup for 14 more days after removal, then are deleted',

      security: 'Security',
      securityText: 'We protect your data with:',
      securityList:
        '• Encryption in transit (HTTPS/TLS)\n• Encryption at rest (database encryption)\n• Row Level Security (RLS) policies\n• Access controls and authentication',

      cookies: 'Cookies and local storage',
      cookiesText: 'We use only the cookies needed for login:',
      cookiesList:
        '• Login session cookies (required to stay signed in)\n\nWe use no tracking or advertising cookies. Plausible sets no cookies. Your browser stores your language and city choice, and, if you join the waitlist, your email and a waitlist token, locally so the app remembers them.',

      changes: 'Changes to this policy',
      changesText:
        'We update this policy when our services or the law change. The date at the top shows the latest version. We tell you about important changes by email or in the app.',

      contact: 'Contact',
      contactText: `For questions about your data or to use your rights, write to ${email}.`,
    },
    de: {
      title: 'Datenschutzerklärung',
      lastUpdated: 'Zuletzt aktualisiert: Januar 2027',
      intro:
        'Diese Erklärung beschreibt in einfacher Sprache, welche personenbezogenen Daten Ummah Flow verarbeitet, warum, wohin sie gehen und welche Rechte Sie nach der Datenschutz-Grundverordnung (DSGVO) haben.',

      dataController: 'Verantwortlicher',
      dataControllerText: `Verantwortlich ist ${name}, ${LEGAL_ADDRESS_LINE}, Deutschland. ${name} betreibt Ummah Flow als Privatperson. E-Mail: ${email}, Telefon: ${phone}.`,

      dataCollection: 'Welche Daten wir verarbeiten',
      dataCollectionText: 'Wir verarbeiten:',
      dataCollectionList:
        '• Kontodaten: E-Mail-Adresse und Name\n• Inhalte, die Sie hinzufügen: Einträge, Empfehlungen, Lesezeichen und Fotos\n• Sprach- und Stadteinstellungen\n• Ortssuchen: die Stadt oder Adresse, die Sie eingeben\n• Technische Daten: IP-Adresse, Browsertyp und Zeitpunkt jeder Anfrage (für die Sicherheit und den Betrieb des Dienstes)\n• Meldungen zu Einträgen: Wenn Sie angemeldet sind, Ihre E-Mail-Adresse bestätigt ist und Ihr Konto mindestens 7 Tage alt ist, können Sie einen Eintrag melden. Wir speichern Ihr Konto, den Eintrag, den Grund und Ihre Notiz, nutzen sie nur zur Moderation von Einträgen (berechtigtes Interesse, Art. 6 Abs. 1 lit. f DSGVO) und löschen sie 6 Monate nachdem die Meldung abgeschlossen wurde',

      legalBasis: 'Rechtsgrundlagen',
      legalBasisText: 'Wir stützen uns auf diese Rechtsgrundlagen nach Art. 6 Abs. 1 DSGVO:',
      legalBasisList:
        '• lit. b Vertrag: um Ihr Konto zu führen und den Dienst bereitzustellen\n• lit. f Berechtigtes Interesse: Sicherheit, Missbrauchsschutz, stabiler Betrieb, Karten und cookielose Besucherstatistik\n• lit. c Rechtliche Pflicht: wenn das Gesetz uns zur Aufbewahrung oder Herausgabe verpflichtet\n• lit. a Einwilligung: wenn wir Sie darum bitten; Sie können sie jederzeit widerrufen',

      dataProcessing: 'Wofür wir Ihre Daten verarbeiten',
      dataProcessingText: 'Wir nutzen Ihre Daten, um:',
      dataProcessingList:
        '• Den Dienst bereitzustellen und zu betreiben\n• Sie anzumelden und Ihr Konto zu schützen\n• Die App in Ihrer Sprache und für Ihre Stadt anzuzeigen\n• Notwendige E-Mails zu senden, etwa Registrierungsbestätigung und Passwort-Zurücksetzung\n• Sicherungen anzulegen, damit der Dienst verfügbar und sicher bleibt und nach Fehlern wiederhergestellt werden kann (berechtigtes Interesse, Art. 6 Abs. 1 lit. f DSGVO)\n• Rechtliche Pflichten zu erfüllen',

      thirdParty: 'Dienstleister und wohin Ihre Daten gehen',
      thirdPartyText:
        'Wir nutzen folgende Dienstleister. Sie verarbeiten Daten in unserem Auftrag auf Grundlage eines Auftragsverarbeitungsvertrags, außer den Kartendiensten, die Ihr Browser direkt aufruft.',
      thirdPartyList:
        '• Supabase (Datenbank, Anmeldung, Dateispeicher): Supabase, Inc., USA. Ihre Daten werden in der EU gespeichert (Frankfurt, Deutschland). Mitarbeitende oder Unterauftragnehmer von Supabase außerhalb der EU können darauf zugreifen; diese Übermittlungen stützen sich auf Standardvertragsklauseln (SCC). Supabase muss uns eine Datenpanne innerhalb von 48 Stunden melden. Rechtsgrundlage: Art. 6 Abs. 1 lit. b DSGVO.\n' +
        '• Hetzner Cloud (Server): Hetzner Online GmbH, Deutschland. Unsere Anwendungsserver stehen in Deutschland. Unsere Sicherungen liegen auf unserem Server in Nürnberg, Deutschland. Rechtsgrundlage: Art. 6 Abs. 1 lit. f DSGVO.\n' +
        '• Resend (E-Mail): ein US-Unternehmen, das Registrierungs-, Anmelde- und Service-E-Mails versendet. E-Mails werden über Irland versendet, aber Resend speichert E-Mail-Metadaten, Protokolle und API-Daten in den USA. Die Übermittlung stützt sich auf das EU-US Data Privacy Framework (DPF) und Standardvertragsklauseln (SCC). Öffnungs- und Klick-Tracking ist ausgeschaltet. Rechtsgrundlage: Art. 6 Abs. 1 lit. b DSGVO.\n' +
        '• Cloudflare (Auslieferung von Inhalten, DNS, Schutz vor Angriffen): Cloudflare, Inc., USA. Jede Anfrage an Ummah Flow läuft über Cloudflare, das Ihre IP-Adresse und Anfragedaten sieht. Daten können in den USA und anderen Ländern verarbeitet werden; eine reine EU-Verarbeitung ist nicht zugesagt. Die Übermittlung stützt sich auf das EU-US Data Privacy Framework (DPF), ergänzend auf Standardvertragsklauseln (SCC). Rechtsgrundlage: Art. 6 Abs. 1 lit. f DSGVO.\n' +
        '• Plausible (Besucherstatistik): Plausible Insights OÜ, Estland (EU), oder unsere eigene Plausible-Installation. Plausible setzt keine Cookies, speichert keine IP-Adressen und bildet keine Nutzerprofile. Es zählt anonyme Summen: Besuche unserer Seiten, die Häufigkeit, mit der bestimmte Schaltflächen gedrückt werden (Anruf-, Website- und Instagram-Schaltfläche bei einem Anbieter sowie die Registrierungs-Schaltflächen auf der Startseite), und wie oft ein Anbieterprofil vervollständigt wird. Jede Zählung wird mit der Seite erfasst, auf der sie stattfand, und gegebenenfalls mit der Art oder Position der Schaltfläche, der Stadt des Anbieters oder der Angabe, ob Telefonnummer oder Website angegeben wurden. Nichts davon wird mit einer Person verknüpft. Rechtsgrundlage: Art. 6 Abs. 1 lit. f DSGVO.\n' +
        '• OpenStreetMap-Karten (tile.openstreetmap.de, betrieben von FOSSGIS e.V., Deutschland): Ihr Browser lädt Kartenbilder direkt von diesem Server, der dabei Ihre IP-Adresse erhält. Rechtsgrundlage: Art. 6 Abs. 1 lit. f DSGVO.\n' +
        '• OpenStreetMap-Suche (nominatim.openstreetmap.org, betrieben von der OpenStreetMap Foundation, Vereinigtes Königreich): Wenn Sie nach einer Adresse oder Stadt suchen, sendet Ihr Browser Ihre IP-Adresse und den eingegebenen Text an diesen Server. Für das Vereinigte Königreich gilt ein Angemessenheitsbeschluss der EU. Rechtsgrundlage: Art. 6 Abs. 1 lit. f DSGVO.\n' +
        '• Push-Benachrichtigungen (freiwillig): Wenn Sie Benachrichtigungen erlauben, erzeugt Ihr Browser eine Push-Adresse, die wir mit Ihrem Konto speichern, zusammen mit dem User-Agent Ihres Browsers (Browsername und -version), der Plattform und der Browsersprache. Nachrichten werden über den Push-Dienst Ihres Browserherstellers zugestellt (zum Beispiel Google, Mozilla oder Apple), der die Push-Adresse in den USA verarbeiten kann; Google und Apple sind unter dem EU-US Data Privacy Framework (DPF) zertifiziert. Sie können Benachrichtigungen jederzeit im Browser abschalten. Rechtsgrundlage: Einwilligung, Art. 6 Abs. 1 lit. a DSGVO.',

      userRights: 'Ihre Rechte',
      userRightsText: 'Sie haben das Recht auf:',
      userRightsList:
        '• Auskunft über Ihre Daten (Art. 15 DSGVO)\n• Berichtigung falscher Daten (Art. 16 DSGVO)\n• Löschung Ihrer Daten (Art. 17 DSGVO)\n• Einschränkung der Verarbeitung (Art. 18 DSGVO)\n• Herausgabe Ihrer Daten in einem maschinenlesbaren Format (Art. 20 DSGVO)\n• Widerspruch gegen Verarbeitung auf Grundlage berechtigter Interessen (Art. 21 DSGVO)\n• Widerruf einer Einwilligung jederzeit mit Wirkung für die Zukunft\n• Beschwerde bei einer Datenschutzaufsichtsbehörde, zum Beispiel beim LfDI Baden-Württemberg (Landesbeauftragter für den Datenschutz und die Informationsfreiheit)',
      userRightsExport: 'Sie können Ihre Daten in den Profileinstellungen herunterladen.',

      dataRetention: 'Wie lange wir Daten speichern',
      dataRetentionText: 'Wir speichern Ihre Daten:',
      dataRetentionList:
        '• Kontodaten und Ihre Inhalte: solange Ihr Konto besteht\n• Nach Löschung Ihres Kontos: sofort aus der Live-Datenbank entfernt\n• Einwilligungsnachweise: solange wir sie als Nachweis brauchen\n• Gesetzlich aufzubewahrende Daten: bis zum Ende der gesetzlichen Frist\n• Sicherungen: Jede Nacht sichern wir die Datenbank und die Fotos der eingetragenen Betriebe und Initiativen auf unserem eigenen Server bei Hetzner in Nürnberg, Deutschland, und können sie zusätzlich auf ein Gerät kopieren, das wir kontrollieren. Jede Sicherung bewahren wir in der Regel 14 Tage auf und löschen sie dann. Schlägt eine nächtliche Sicherung fehl, bleiben ältere Sicherungen bis zum nächsten erfolgreichen Lauf erhalten und können so länger gespeichert sein\n• Verschlüsselung: Datenbanksicherungen werden verschlüsselt, bevor sie gespeichert werden. Der Schlüssel zum Entschlüsseln wird getrennt vom Server aufbewahrt und nie auf ihm gespeichert\n• Gelöschte Daten in Sicherungen: Nachdem Sie Ihr Konto gelöscht oder die Löschung von Daten verlangt haben, werden diese sofort aus der Live-Datenbank entfernt. Aus den Sicherungen verschwinden diese, sobald die letzte Sicherung gelöscht ist, die sie enthält, in der Regel nach 14 Tagen. Vom Dienst entfernte Fotos bleiben in der Regel noch 14 Tage nach dem Entfernen in der Sicherung und werden dann gelöscht',

      security: 'Sicherheit',
      securityText: 'Wir schützen Ihre Daten durch:',
      securityList:
        '• Verschlüsselung bei der Übertragung (HTTPS/TLS)\n• Verschlüsselung im Ruhezustand (Datenbankverschlüsselung)\n• Row Level Security (RLS) Richtlinien\n• Zugriffskontrollen und Authentifizierung',

      cookies: 'Cookies und lokaler Speicher',
      cookiesText: 'Wir verwenden nur Cookies, die für die Anmeldung nötig sind:',
      cookiesList:
        '• Sitzungs-Cookies für die Anmeldung (nötig, um angemeldet zu bleiben)\n\nWir verwenden keine Tracking- oder Werbe-Cookies. Plausible setzt keine Cookies. Ihr Browser speichert Ihre Sprach- und Stadtwahl und, wenn Sie sich auf die Warteliste setzen, Ihre E-Mail-Adresse und ein Wartelisten-Token lokal, damit die App sie sich merkt.',

      changes: 'Änderungen dieser Erklärung',
      changesText:
        'Wir passen diese Erklärung an, wenn sich unsere Dienste oder das Recht ändern. Das Datum oben zeigt die aktuelle Fassung. Über wichtige Änderungen informieren wir Sie per E-Mail oder in der App.',

      contact: 'Kontakt',
      contactText: `Für Fragen zu Ihren Daten oder um Ihre Rechte auszuüben, schreiben Sie an ${email}.`,
    },
    ar: {
      title: 'سياسة الخصوصية',
      lastUpdated: 'آخر تحديث: يناير 2027',
      intro:
        'توضح هذه السياسة بلغة بسيطة البيانات الشخصية التي يعالجها Ummah Flow، ولماذا، وإلى أين تذهب، وما هي حقوقك بموجب اللائحة العامة لحماية البيانات في الاتحاد الأوروبي (GDPR).',

      dataController: 'المسؤول عن البيانات',
      dataControllerText: `المسؤول عن البيانات هو ${ltr(name)}، ${ltr(LEGAL_ADDRESS_LINE)}، ألمانيا. يدير ${ltr(name)} منصة Ummah Flow بصفته فردًا. البريد الإلكتروني: ${ltr(email)}، الهاتف: ${ltr(phone)}.`,

      dataCollection: 'البيانات التي نعالجها',
      dataCollectionText: 'نعالج:',
      dataCollectionList:
        '• بيانات الحساب: البريد الإلكتروني والاسم\n• المحتوى الذي تضيفه: القوائم والتوصيات والإشارات المرجعية والصور\n• تفضيلات اللغة والمدينة\n• عمليات البحث عن المواقع: المدينة أو العنوان الذي تكتبه\n• البيانات التقنية: عنوان IP ونوع المتصفح ووقت كل طلب (للأمان ولتشغيل الخدمة)\n• بلاغات الإدراجات: إذا كنت مسجلاً الدخول وكان بريدك الإلكتروني مؤكدًا وعمر حسابك 7 أيام على الأقل، يمكنك الإبلاغ عن إدراج. نخزن حسابك والإدراج والسبب وملاحظتك، ونستخدمها فقط للإشراف على الإدراجات (المصلحة المشروعة، المادة 6(1)(و) من اللائحة العامة لحماية البيانات)، ونحذفها بعد 6 أشهر من إغلاق البلاغ',

      legalBasis: 'الأساس القانوني',
      legalBasisText: 'نعتمد على الأسس القانونية التالية وفق المادة 6(1) من GDPR:',
      legalBasisList:
        '• (b) العقد: لإدارة حسابك وتقديم الخدمة\n• (f) المصلحة المشروعة: الأمان ومنع إساءة الاستخدام واستقرار الخدمة والخرائط وإحصاءات الزوار بدون ملفات تعريف الارتباط\n• (c) الالتزام القانوني: عندما يلزمنا القانون بحفظ البيانات أو الإفصاح عنها\n• (a) الموافقة: عندما نطلبها منك؛ ويمكنك سحبها في أي وقت',

      dataProcessing: 'لماذا نعالج بياناتك',
      dataProcessingText: 'نستخدم بياناتك من أجل:',
      dataProcessingList:
        '• تقديم الخدمة وصيانتها\n• تسجيل دخولك وحماية حسابك\n• عرض التطبيق بلغتك ولمدينتك\n• إرسال الرسائل الضرورية مثل تأكيد التسجيل وإعادة تعيين كلمة المرور\n• الاحتفاظ بنسخ احتياطية لتبقى الخدمة متاحة وآمنة ويمكن استعادتها بعد الأخطاء (المصلحة المشروعة، المادة 6(1)(f) من GDPR)\n• الوفاء بالالتزامات القانونية',

      thirdParty: 'مقدمو الخدمات وإلى أين تذهب بياناتك',
      thirdPartyText:
        'نستخدم مقدمي الخدمات التاليين. يعالجون البيانات نيابةً عنا بموجب اتفاقية معالجة بيانات، باستثناء خدمات الخرائط التي يتصل بها متصفحك مباشرة.',
      thirdPartyList:
        '• Supabase (قاعدة البيانات وتسجيل الدخول وتخزين الملفات): Supabase, Inc.، الولايات المتحدة. تُخزَّن بياناتك في الاتحاد الأوروبي (Frankfurt، ألمانيا). قد يصل إليها موظفو Supabase أو معالجون فرعيون خارج الاتحاد الأوروبي؛ وتستند هذه النقلات إلى البنود التعاقدية القياسية (SCC). يجب على Supabase إبلاغنا بأي خرق للبيانات خلال 48 ساعة. الأساس القانوني: المادة 6(1)(b) من GDPR.\n' +
        '• Hetzner Cloud (الخوادم): Hetzner Online GmbH، ألمانيا. خوادم التطبيق لدينا في ألمانيا، وتُخزَّن نسخنا الاحتياطية على خادمنا في نورنبرغ، ألمانيا. الأساس القانوني: المادة 6(1)(f) من GDPR.\n' +
        '• Resend (البريد الإلكتروني): شركة أمريكية ترسل رسائل التسجيل وتسجيل الدخول والخدمة. تُرسل الرسائل عبر أيرلندا، لكن Resend تخزن بيانات الرسائل الوصفية والسجلات وسجلات API في الولايات المتحدة. يستند النقل إلى إطار خصوصية البيانات بين الاتحاد الأوروبي والولايات المتحدة (DPF) والبنود التعاقدية القياسية (SCC). تتبع فتح الرسائل والنقرات معطّل. الأساس القانوني: المادة 6(1)(b) من GDPR.\n' +
        '• Cloudflare (توصيل المحتوى وDNS والحماية من الهجمات): Cloudflare, Inc.، الولايات المتحدة. يمر كل طلب إلى Ummah Flow عبر Cloudflare، التي ترى عنوان IP الخاص بك وبيانات الطلب. قد تُعالج البيانات في الولايات المتحدة ودول أخرى؛ ولا يوجد التزام بالمعالجة داخل الاتحاد الأوروبي فقط. يستند النقل إلى إطار خصوصية البيانات (DPF)، مع البنود التعاقدية القياسية (SCC) كبديل. الأساس القانوني: المادة 6(1)(f) من GDPR.\n' +
        '• Plausible (إحصاءات الزوار): Plausible Insights OÜ، إستونيا (الاتحاد الأوروبي)، أو نسخة Plausible الخاصة بنا. لا يضع Plausible ملفات تعريف ارتباط، ولا يخزن عناوين IP، ولا ينشئ ملفات تعريف للمستخدمين. يحسب مجاميع مجهولة: زيارات صفحاتنا، وعدد مرات الضغط على أزرار معينة (أزرار الاتصال والموقع الإلكتروني وإنستغرام لدى مزوّد الخدمة، وأزرار التسجيل في الصفحة الرئيسية)، وعدد مرات إكمال ملف مزوّد الخدمة. يُسجَّل كل عدّ مع الصفحة التي حدث فيها، وعند الاقتضاء نوع الزر أو موضعه، ومدينة المزوّد، أو ما إذا كان قد أُدخل رقم هاتف أو موقع إلكتروني. لا شيء من ذلك يُربط بشخص. الأساس القانوني: المادة 6(1)(f) من GDPR.\n' +
        '• خرائط OpenStreetMap (tile.openstreetmap.de، تديرها FOSSGIS e.V.، ألمانيا): يحمّل متصفحك صور الخرائط مباشرة من هذا الخادم، الذي يتلقى عنوان IP الخاص بك. الأساس القانوني: المادة 6(1)(f) من GDPR.\n' +
        '• بحث OpenStreetMap (nominatim.openstreetmap.org، تديره مؤسسة OpenStreetMap، المملكة المتحدة): عند البحث عن عنوان أو مدينة، يرسل متصفحك عنوان IP الخاص بك والنص الذي تكتبه إلى هذا الخادم. للمملكة المتحدة قرار كفاية من الاتحاد الأوروبي. الأساس القانوني: المادة 6(1)(f) من GDPR.\n' +
        '• الإشعارات الفورية (اختيارية): إذا سمحت بالإشعارات، ينشئ متصفحك عنوان إشعارات نخزنه مع حسابك، مع وكيل المستخدم لمتصفحك (اسم المتصفح وإصداره) والمنصة ولغة المتصفح. تُسلَّم الرسائل عبر خدمة الإشعارات التابعة لصانع متصفحك (مثل Google أو Mozilla أو Apple)، والتي قد تعالج هذا العنوان في الولايات المتحدة؛ وGoogle وApple معتمدتان ضمن إطار خصوصية البيانات بين الاتحاد الأوروبي والولايات المتحدة (DPF). يمكنك إيقاف الإشعارات في أي وقت من متصفحك. الأساس القانوني: الموافقة، المادة 6(1)(a) من GDPR.',

      userRights: 'حقوقك',
      userRightsText: 'لديك الحق في:',
      userRightsList:
        '• الاطلاع على بياناتك (المادة 15 من GDPR)\n• تصحيح البيانات غير الدقيقة (المادة 16)\n• حذف بياناتك (المادة 17)\n• تقييد المعالجة (المادة 18)\n• الحصول على بياناتك بتنسيق قابل للقراءة آليًا (المادة 20)\n• الاعتراض على المعالجة القائمة على المصلحة المشروعة (المادة 21)\n• سحب الموافقة في أي وقت بأثر مستقبلي\n• تقديم شكوى إلى سلطة حماية البيانات، مثل LfDI Baden-Württemberg (مفوض حماية البيانات وحرية المعلومات في ولاية بادن-فورتمبيرغ)',
      userRightsExport: 'يمكنك تنزيل بياناتك من إعدادات الملف الشخصي.',

      dataRetention: 'مدة الاحتفاظ بالبيانات',
      dataRetentionText: 'نحتفظ ببياناتك:',
      dataRetentionList:
        '• بيانات الحساب ومحتواك: طالما أن حسابك موجود\n• بعد حذف حسابك: تُزال فورًا من قاعدة البيانات الحية\n• سجلات الموافقة: طالما احتجنا إليها لإثبات الموافقة\n• البيانات التي يلزمنا القانون بحفظها: حتى انتهاء مدة الحفظ القانونية\n• النسخ الاحتياطية: كل ليلة ننسخ قاعدة البيانات وصور الأنشطة والمبادرات المدرجة احتياطيًا على خادمنا الخاص لدى Hetzner في نورنبرغ، ألمانيا، وقد ننسخها أيضًا إلى جهاز نتحكم فيه. نحتفظ عادةً بكل نسخة احتياطية 14 يومًا ثم نحذفها. إذا فشلت نسخة احتياطية ليلية، نحتفظ بالنسخ الأقدم حتى أول تشغيل ناجح تالٍ، لذا قد تبقى مدة أطول\n• التشفير: تُشفَّر النسخ الاحتياطية لقاعدة البيانات قبل حفظها. يُحفظ مفتاح فك تشفيرها منفصلًا عن الخادم ولا يُخزَّن عليه أبدًا\n• البيانات المحذوفة في النسخ الاحتياطية: بعد حذف حسابك أو طلب حذف بياناتك، تُزال فورًا من قاعدة البيانات الحية. وتختفي من النسخ الاحتياطية عند حذف آخر نسخة تحتويها، عادةً بعد 14 يومًا. الصور التي أُزيلت من الخدمة تبقى عادةً في النسخة الاحتياطية 14 يومًا أخرى بعد إزالتها ثم تُحذف',

      security: 'الأمان',
      securityText: 'نحمي بياناتك من خلال:',
      securityList:
        '• التشفير أثناء النقل (HTTPS/TLS)\n• التشفير أثناء التخزين (تشفير قاعدة البيانات)\n• سياسات أمان مستوى الصف (RLS)\n• ضوابط الوصول والمصادقة',

      cookies: 'ملفات تعريف الارتباط والتخزين المحلي',
      cookiesText: 'نستخدم فقط ملفات تعريف الارتباط اللازمة لتسجيل الدخول:',
      cookiesList:
        '• ملفات تعريف ارتباط جلسة تسجيل الدخول (مطلوبة للبقاء مسجلاً)\n\nلا نستخدم ملفات تعريف ارتباط للتتبع أو الإعلانات. لا يضع Plausible أي ملفات تعريف ارتباط. يحفظ متصفحك اختيارك للغة والمدينة، وبريدك الإلكتروني ورمز قائمة الانتظار إذا انضممت إلى قائمة الانتظار، محليًا ليتذكرها التطبيق.',

      changes: 'التغييرات على هذه السياسة',
      changesText:
        'نحدّث هذه السياسة عندما تتغير خدماتنا أو القانون. يوضح التاريخ في الأعلى أحدث نسخة. نبلغك بالتغييرات المهمة عبر البريد الإلكتروني أو داخل التطبيق.',

      contact: 'اتصل بنا',
      contactText: `للأسئلة حول بياناتك أو لممارسة حقوقك، راسلنا على ${ltr(email)}.`,
    },
    tr: {
      title: 'Gizlilik Politikası',
      lastUpdated: 'Son güncelleme: Ocak 2027',
      intro:
        "Bu politika, Ummah Flow'un hangi kişisel verileri işlediğini, neden işlediğini, verilerin nereye gittiğini ve AB Genel Veri Koruma Yönetmeliği (GDPR) kapsamındaki haklarınızı sade bir dille açıklar.",

      dataController: 'Veri sorumlusu',
      dataControllerText: `Veri sorumlusu ${name}, ${LEGAL_ADDRESS_LINE}, Almanya'dır. ${name}, Ummah Flow'u bireysel olarak işletir. E-posta: ${email}, telefon: ${phone}.`,

      dataCollection: 'Hangi verileri işliyoruz',
      dataCollectionText: 'Şunları işliyoruz:',
      dataCollectionList:
        '• Hesap verileri: e-posta adresi ve isim\n• Eklediğiniz içerik: kayıtlar, öneriler, yer imleri ve fotoğraflar\n• Dil ve şehir tercihleri\n• Konum aramaları: yazdığınız şehir veya adres\n• Teknik veriler: IP adresi, tarayıcı türü ve her isteğin zamanı (güvenlik ve hizmetin çalışması için)\n• İlan bildirimleri: Giriş yaptıysanız, e-postanız onaylıysa ve hesabınız en az 7 günlükse bir ilanı bildirebilirsiniz. Bildirimde hesabınızı, ilanı, nedeni ve notunuzu saklarız; bunları yalnızca ilanları denetlemek için kullanırız (meşru menfaat, GDPR md. 6(1)(f)) ve bildirim kapatıldıktan 6 ay sonra sileriz',

      legalBasis: 'Hukuki dayanak',
      legalBasisText: "GDPR Madde 6(1)'deki şu hukuki dayanaklara dayanıyoruz:",
      legalBasisList:
        '• (b) Sözleşme: hesabınızı yönetmek ve hizmeti sunmak için\n• (f) Meşru menfaat: güvenlik, kötüye kullanımın önlenmesi, istikrarlı hizmet, haritalar ve çerezsiz ziyaretçi istatistikleri\n• (c) Yasal yükümlülük: yasa verileri saklamamızı veya paylaşmamızı gerektirdiğinde\n• (a) Onay: sizden istediğimizde; onayınızı istediğiniz zaman geri çekebilirsiniz',

      dataProcessing: 'Verilerinizi neden işliyoruz',
      dataProcessingText: 'Verilerinizi şunlar için kullanırız:',
      dataProcessingList:
        '• Hizmeti sunmak ve sürdürmek\n• Girişinizi yapmak ve hesabınızı korumak\n• Uygulamayı dilinizde ve şehriniz için göstermek\n• Kayıt onayı ve şifre sıfırlama gibi gerekli e-postaları göndermek\n• Hizmetin erişilebilir ve güvenli kalması ve hatalardan sonra geri yüklenebilmesi için yedek almak (meşru menfaat, GDPR Madde 6(1)(f))\n• Yasal yükümlülükleri yerine getirmek',

      thirdParty: 'Hizmet sağlayıcılar ve verilerinizin gittiği yer',
      thirdPartyText:
        'Aşağıdaki sağlayıcıları kullanıyoruz. Tarayıcınızın doğrudan bağlandığı harita hizmetleri dışında, verileri bir veri işleme sözleşmesi kapsamında bizim adımıza işlerler.',
      thirdPartyList:
        "• Supabase (veritabanı, giriş, dosya depolama): Supabase, Inc., ABD. Verileriniz AB'de saklanır (Frankfurt, Almanya). AB dışındaki Supabase çalışanları veya alt işleyiciler verilere erişebilir; bu aktarımlar Standart Sözleşme Maddelerine (SCC) dayanır. Supabase bir veri ihlalini bize 48 saat içinde bildirmek zorundadır. Hukuki dayanak: GDPR Madde 6(1)(b).\n" +
        "• Hetzner Cloud (sunucular): Hetzner Online GmbH, Almanya. Uygulama sunucularımız Almanya'dadır. Yedeklerimiz Almanya'nın Nürnberg kentindeki sunucumuzda saklanır. Hukuki dayanak: GDPR Madde 6(1)(f).\n" +
        "• Resend (e-posta): kayıt, giriş ve hizmet e-postalarını gönderen bir ABD şirketi. E-postalar İrlanda üzerinden gönderilir, ancak Resend e-posta meta verilerini, kayıtları ve API kayıtlarını ABD'de saklar. Aktarımlar AB-ABD Veri Gizliliği Çerçevesine (DPF) ve Standart Sözleşme Maddelerine (SCC) dayanır. Açılma ve tıklama takibi kapalıdır. Hukuki dayanak: GDPR Madde 6(1)(b).\n" +
        "• Cloudflare (içerik dağıtımı, DNS, saldırılara karşı koruma): Cloudflare, Inc., ABD. Ummah Flow'a yapılan her istek Cloudflare üzerinden geçer; Cloudflare IP adresinizi ve istek verilerini görür. Veriler ABD'de ve diğer ülkelerde işlenebilir; yalnızca AB içinde işleme taahhüdü yoktur. Aktarımlar AB-ABD Veri Gizliliği Çerçevesine (DPF), yedek olarak Standart Sözleşme Maddelerine (SCC) dayanır. Hukuki dayanak: GDPR Madde 6(1)(f).\n" +
        '• Plausible (ziyaretçi istatistikleri): Plausible Insights OÜ, Estonya (AB) veya kendi Plausible kurulumumuz. Plausible çerez kullanmaz, IP adresi saklamaz ve kullanıcı profili oluşturmaz. Anonim toplamları sayar: sayfalarımıza yapılan ziyaretleri, belirli düğmelere kaç kez basıldığını (bir hizmet sağlayıcıdaki arama, web sitesi ve Instagram düğmeleri ile başlangıç sayfasındaki kayıt düğmeleri) ve bir sağlayıcı profilinin kaç kez tamamlandığını. Her sayım, gerçekleştiği sayfayla ve gerektiğinde düğmenin türü veya konumu, sağlayıcının şehri ya da bir telefon numarası veya web sitesi verilip verilmediği bilgisiyle kaydedilir. Bunların hiçbiri bir kişiyle ilişkilendirilmez. Hukuki dayanak: GDPR Madde 6(1)(f).\n' +
        '• OpenStreetMap haritaları (tile.openstreetmap.de, FOSSGIS e.V., Almanya tarafından işletilir): tarayıcınız harita görüntülerini doğrudan bu sunucudan yükler ve sunucu IP adresinizi alır. Hukuki dayanak: GDPR Madde 6(1)(f).\n' +
        "• OpenStreetMap araması (nominatim.openstreetmap.org, OpenStreetMap Foundation, Birleşik Krallık tarafından işletilir): bir adres veya şehir aradığınızda tarayıcınız IP adresinizi ve yazdığınız metni bu sunucuya gönderir. Birleşik Krallık için AB'nin bir yeterlilik kararı vardır. Hukuki dayanak: GDPR Madde 6(1)(f).\n" +
        "• Anlık bildirimler (isteğe bağlı): Bildirimlere izin verirseniz tarayıcınız, hesabınızla birlikte sakladığımız bir bildirim adresi oluşturur; bunu tarayıcınızın kullanıcı aracısı (tarayıcı adı ve sürümü), platform ve tarayıcı diliyle birlikte saklarız. Mesajlar tarayıcı üreticinizin bildirim hizmeti (örneğin Google, Mozilla veya Apple) üzerinden iletilir; bu hizmet bildirim adresini ABD'de işleyebilir. Google ve Apple, AB-ABD Veri Gizliliği Çerçevesi (DPF) kapsamında sertifikalıdır. Bildirimleri tarayıcınızdan istediğiniz zaman kapatabilirsiniz. Hukuki dayanak: onay, GDPR Madde 6(1)(a).",

      userRights: 'Haklarınız',
      userRightsText: 'Şu haklara sahipsiniz:',
      userRightsList:
        '• Verilerinize erişim (GDPR Madde 15)\n• Yanlış verilerin düzeltilmesi (Madde 16)\n• Verilerinizin silinmesi (Madde 17)\n• İşlemenin kısıtlanması (Madde 18)\n• Verilerinizi makinece okunabilir bir formatta alma (Madde 20)\n• Meşru menfaate dayalı işlemeye itiraz (Madde 21)\n• Onayınızı istediğiniz zaman, ileriye dönük olarak geri çekme\n• Bir veri koruma otoritesine şikâyet, örneğin LfDI Baden-Württemberg (Baden-Württemberg Veri Koruma ve Bilgi Edinme Özgürlüğü Komiseri)',
      userRightsExport: 'Verilerinizi profil ayarlarınızdan indirebilirsiniz.',

      dataRetention: 'Verileri ne kadar saklıyoruz',
      dataRetentionText: 'Verilerinizi şu süre saklarız:',
      dataRetentionList:
        "• Hesap verileri ve içeriğiniz: hesabınız var olduğu sürece\n• Hesabınızı sildikten sonra: canlı veritabanından hemen kaldırılır\n• Onay kayıtları: onayı kanıtlamak için gerektiği sürece\n• Yasanın saklamamızı gerektirdiği veriler: yasal saklama süresi bitene kadar\n• Yedekler: Her gece veritabanını ve listelenen işletme ve girişimlerin fotoğraflarını Almanya'nın Nürnberg kentinde, Hetzner'deki kendi sunucumuza yedekleriz ve bunları kontrolümüzdeki bir cihaza da kopyalayabiliriz. Her yedeği genellikle 14 gün saklarız, sonra sileriz. Gece yedeği başarısız olursa eski yedekler bir sonraki başarılı çalışmaya kadar tutulur, bu yüzden daha uzun kalabilir\n• Şifreleme: Veritabanı yedekleri kaydedilmeden önce şifrelenir. Şifreyi çözmek için gereken anahtar sunucudan ayrı tutulur ve asla sunucuda saklanmaz\n• Yedeklerdeki silinmiş veriler: Hesabınızı sildikten veya verilerin silinmesini istedikten sonra veriler canlı veritabanından hemen kaldırılır. Veriler, onları içeren son yedek silindiğinde, genellikle 14 gün sonra yedeklerden kaybolur. Hizmetten kaldırılan fotoğraflar kaldırıldıktan sonra genellikle 14 gün daha yedekte kalır, sonra silinir",

      security: 'Güvenlik',
      securityText: 'Verilerinizi şunlarla koruyoruz:',
      securityList:
        '• Aktarım sırasında şifreleme (HTTPS/TLS)\n• Depolamada şifreleme (veritabanı şifreleme)\n• Satır Düzeyi Güvenlik (RLS) politikaları\n• Erişim kontrolleri ve kimlik doğrulama',

      cookies: 'Çerezler ve yerel depolama',
      cookiesText: 'Yalnızca giriş için gerekli çerezleri kullanırız:',
      cookiesList:
        '• Giriş oturumu çerezleri (oturumunuzun açık kalması için gerekli)\n\nİzleme veya reklam çerezi kullanmayız. Plausible çerez kullanmaz. Tarayıcınız dil ve şehir seçiminizi ve bekleme listesine katılırsanız e-posta adresinizi ve bir bekleme listesi belirtecini yerel olarak saklar, böylece uygulama bunları hatırlar.',

      changes: 'Bu politikadaki değişiklikler',
      changesText:
        'Hizmetlerimiz veya yasa değiştiğinde bu politikayı güncelleriz. Üstteki tarih en güncel sürümü gösterir. Önemli değişiklikleri e-posta veya uygulama içinden bildiririz.',

      contact: 'İletişim',
      contactText: `Verilerinizle ilgili sorular veya haklarınızı kullanmak için ${email} adresine yazın.`,
    },
    ur: {
      title: 'رازداری کی پالیسی',
      lastUpdated: 'آخری تازہ کاری: جنوری 2027',
      intro:
        'یہ پالیسی آسان زبان میں بتاتی ہے کہ Ummah Flow کون سا ذاتی ڈیٹا استعمال کرتا ہے، کیوں، یہ کہاں جاتا ہے اور یورپی یونین کے جنرل ڈیٹا پروٹیکشن ریگولیشن (GDPR) کے تحت آپ کے کیا حقوق ہیں۔',

      dataController: 'ذمہ دار کون ہے',
      dataControllerText: `ڈیٹا کے ذمہ دار ${ltr(name)}، ${ltr(LEGAL_ADDRESS_LINE)}، جرمنی ہیں۔ ${ltr(name)} Ummah Flow کو ایک نجی فرد کے طور پر چلاتے ہیں۔ ای میل: ${ltr(email)}، فون: ${ltr(phone)}۔`,

      dataCollection: 'ہم کون سا ڈیٹا استعمال کرتے ہیں',
      dataCollectionText: 'ہم یہ ڈیٹا استعمال کرتے ہیں:',
      dataCollectionList:
        '• اکاؤنٹ کا ڈیٹا: ای میل ایڈریس اور نام\n• آپ کا شامل کردہ مواد: فہرستیں، سفارشات، بُک مارکس اور تصاویر\n• زبان اور شہر کی ترجیحات\n• مقام کی تلاش: وہ شہر یا پتہ جو آپ لکھتے ہیں\n• تکنیکی ڈیٹا: IP ایڈریس، براؤزر کی قسم اور ہر درخواست کا وقت (سیکیورٹی اور سروس چلانے کے لیے)\n• لسٹنگ کی رپورٹس: اگر آپ سائن اِن ہیں، آپ کا ای میل تصدیق شدہ ہے اور آپ کا اکاؤنٹ کم از کم 7 دن پرانا ہے تو آپ کسی لسٹنگ کی رپورٹ کر سکتے ہیں۔ ہم آپ کا اکاؤنٹ، لسٹنگ، وجہ اور آپ کا نوٹ محفوظ کرتے ہیں، انہیں صرف لسٹنگز کی نگرانی کے لیے استعمال کرتے ہیں (جائز مفاد، GDPR آرٹیکل 6(1)(f))، اور رپورٹ بند ہونے کے 6 ماہ بعد حذف کر دیتے ہیں',

      legalBasis: 'قانونی بنیاد',
      legalBasisText: 'ہم GDPR کے آرٹیکل 6(1) کی ان قانونی بنیادوں پر انحصار کرتے ہیں:',
      legalBasisList:
        '• (b) معاہدہ: آپ کا اکاؤنٹ چلانے اور سروس فراہم کرنے کے لیے\n• (f) جائز مفاد: سیکیورٹی، غلط استعمال کی روک تھام، مستحکم سروس، نقشے اور بغیر کوکیز کے وزیٹر اعداد و شمار\n• (c) قانونی ذمہ داری: جب قانون ہمیں ڈیٹا رکھنے یا ظاہر کرنے کا پابند کرے\n• (a) رضامندی: جب ہم آپ سے مانگیں؛ آپ اسے کسی بھی وقت واپس لے سکتے ہیں',

      dataProcessing: 'ہم آپ کا ڈیٹا کیوں استعمال کرتے ہیں',
      dataProcessingText: 'ہم آپ کا ڈیٹا ان کاموں کے لیے استعمال کرتے ہیں:',
      dataProcessingList:
        '• سروس فراہم کرنا اور چلانا\n• آپ کو لاگ ان کرنا اور آپ کے اکاؤنٹ کو محفوظ رکھنا\n• ایپ کو آپ کی زبان اور آپ کے شہر کے لیے دکھانا\n• ضروری ای میلز بھیجنا، جیسے سائن اپ کی تصدیق اور پاس ورڈ ری سیٹ\n• بیک اپ رکھنا تاکہ سروس دستیاب اور محفوظ رہے اور غلطیوں کے بعد بحال کی جا سکے (جائز مفاد، GDPR آرٹیکل 6(1)(f))\n• قانونی ذمہ داریاں پوری کرنا',

      thirdParty: 'سروس فراہم کنندگان اور آپ کا ڈیٹا کہاں جاتا ہے',
      thirdPartyText:
        'ہم درج ذیل فراہم کنندگان استعمال کرتے ہیں۔ وہ ڈیٹا پروسیسنگ معاہدے کے تحت ہماری طرف سے ڈیٹا پروسیس کرتے ہیں، سوائے نقشے کی سروسز کے، جن سے آپ کا براؤزر براہ راست رابطہ کرتا ہے۔',
      thirdPartyList:
        '• Supabase (ڈیٹا بیس، لاگ ان، فائل اسٹوریج): Supabase, Inc.، امریکہ۔ آپ کا ڈیٹا یورپی یونین میں (Frankfurt، جرمنی) محفوظ ہوتا ہے۔ یورپی یونین سے باہر Supabase کا عملہ یا ذیلی پروسیسرز اس تک رسائی حاصل کر سکتے ہیں؛ یہ منتقلیاں معیاری معاہداتی شقوں (SCC) پر مبنی ہیں۔ Supabase کو ڈیٹا کی خلاف ورزی کی اطلاع ہمیں 48 گھنٹوں کے اندر دینی ہوتی ہے۔ قانونی بنیاد: GDPR آرٹیکل 6(1)(b)۔\n' +
        '• Hetzner Cloud (سرورز): Hetzner Online GmbH، جرمنی۔ ہمارے ایپلیکیشن سرورز جرمنی میں ہیں۔ ہمارے بیک اپ نیورمبرگ، جرمنی میں ہمارے سرور پر محفوظ ہوتے ہیں۔ قانونی بنیاد: GDPR آرٹیکل 6(1)(f)۔\n' +
        '• Resend (ای میل): ایک امریکی کمپنی جو سائن اپ، لاگ ان اور سروس ای میلز بھیجتی ہے۔ ای میلز آئرلینڈ کے راستے بھیجی جاتی ہیں، لیکن Resend ای میل میٹا ڈیٹا، لاگز اور API ریکارڈز امریکہ میں محفوظ کرتی ہے۔ منتقلی EU-US ڈیٹا پرائیویسی فریم ورک (DPF) اور معیاری معاہداتی شقوں (SCC) پر مبنی ہے۔ ای میل کھولنے اور کلک کی ٹریکنگ بند ہے۔ قانونی بنیاد: GDPR آرٹیکل 6(1)(b)۔\n' +
        '• Cloudflare (مواد کی ترسیل، DNS، حملوں سے تحفظ): Cloudflare, Inc.، امریکہ۔ Ummah Flow کو ہر درخواست Cloudflare سے گزرتی ہے، جو آپ کا IP ایڈریس اور درخواست کا ڈیٹا دیکھتا ہے۔ ڈیٹا امریکہ اور دوسرے ممالک میں پروسیس ہو سکتا ہے؛ صرف یورپی یونین میں پروسیسنگ کا کوئی وعدہ نہیں۔ منتقلی EU-US ڈیٹا پرائیویسی فریم ورک (DPF) پر، اور متبادل کے طور پر معیاری معاہداتی شقوں (SCC) پر مبنی ہے۔ قانونی بنیاد: GDPR آرٹیکل 6(1)(f)۔\n' +
        '• Plausible (وزیٹر کے اعداد و شمار): Plausible Insights OÜ، ایسٹونیا (یورپی یونین)، یا ہماری اپنی Plausible تنصیب۔ Plausible کوئی کوکیز نہیں لگاتا، IP ایڈریس محفوظ نہیں کرتا اور صارف پروفائل نہیں بناتا۔ یہ گمنام کل تعداد گنتا ہے: ہمارے صفحات کی وزٹس، مخصوص بٹن کتنی بار دبائے گئے (کسی فراہم کنندہ پر کال، ویب سائٹ اور انسٹاگرام کے بٹن، اور شروع کے صفحے پر سائن اپ کے بٹن)، اور کسی فراہم کنندہ کا پروفائل کتنی بار مکمل کیا گیا۔ ہر گنتی اس صفحے کے ساتھ درج ہوتی ہے جہاں وہ ہوئی، اور جہاں متعلق ہو بٹن کی قسم یا مقام، فراہم کنندہ کے شہر، یا اس بات کے ساتھ کہ فون نمبر یا ویب سائٹ دی گئی یا نہیں۔ ان میں سے کچھ بھی کسی شخص سے منسلک نہیں کیا جاتا۔ قانونی بنیاد: GDPR آرٹیکل 6(1)(f)۔\n' +
        '• OpenStreetMap نقشے (tile.openstreetmap.de، جسے FOSSGIS e.V.، جرمنی چلاتا ہے): آپ کا براؤزر نقشے کی تصاویر براہ راست اس سرور سے لوڈ کرتا ہے، جسے آپ کا IP ایڈریس ملتا ہے۔ قانونی بنیاد: GDPR آرٹیکل 6(1)(f)۔\n' +
        '• OpenStreetMap تلاش (nominatim.openstreetmap.org، جسے OpenStreetMap Foundation، برطانیہ چلاتی ہے): جب آپ کوئی پتہ یا شہر تلاش کرتے ہیں تو آپ کا براؤزر آپ کا IP ایڈریس اور آپ کا لکھا ہوا متن اس سرور کو بھیجتا ہے۔ برطانیہ کے لیے یورپی یونین کا ایڈیکویسی فیصلہ موجود ہے۔ قانونی بنیاد: GDPR آرٹیکل 6(1)(f)۔\n' +
        '• پُش نوٹیفکیشنز (اختیاری): اگر آپ نوٹیفکیشنز کی اجازت دیتے ہیں تو آپ کا براؤزر ایک پُش ایڈریس بناتا ہے جسے ہم آپ کے اکاؤنٹ کے ساتھ محفوظ کرتے ہیں، اس کے ساتھ آپ کے براؤزر کا یوزر ایجنٹ (براؤزر کا نام اور ورژن)، پلیٹ فارم اور براؤزر کی زبان بھی۔ پیغامات آپ کے براؤزر بنانے والے کی پُش سروس (مثلاً Google، Mozilla یا Apple) کے ذریعے پہنچائے جاتے ہیں، جو یہ ایڈریس امریکہ میں پروسیس کر سکتی ہے؛ Google اور Apple، EU-US ڈیٹا پرائیویسی فریم ورک (DPF) کے تحت تصدیق شدہ ہیں۔ آپ کسی بھی وقت براؤزر میں نوٹیفکیشنز بند کر سکتے ہیں۔ قانونی بنیاد: رضامندی، GDPR آرٹیکل 6(1)(a)۔',

      userRights: 'آپ کے حقوق',
      userRightsText: 'آپ کو یہ حقوق حاصل ہیں:',
      userRightsList:
        '• اپنے ڈیٹا تک رسائی (GDPR آرٹیکل 15)\n• غلط ڈیٹا کی درستگی (آرٹیکل 16)\n• اپنا ڈیٹا حذف کروانا (آرٹیکل 17)\n• پروسیسنگ کو محدود کرنا (آرٹیکل 18)\n• اپنا ڈیٹا مشین سے پڑھنے کے قابل فارمیٹ میں حاصل کرنا (آرٹیکل 20)\n• جائز مفاد پر مبنی پروسیسنگ پر اعتراض (آرٹیکل 21)\n• کسی بھی وقت رضامندی واپس لینا، آئندہ کے لیے\n• کسی ڈیٹا پروٹیکشن اتھارٹی سے شکایت، مثلاً LfDI Baden-Württemberg (ریاست باڈن ورٹمبرگ کے ڈیٹا پروٹیکشن اور معلومات کی آزادی کے کمشنر)',
      userRightsExport: 'آپ اپنا ڈیٹا پروفائل کی ترتیبات سے ڈاؤن لوڈ کر سکتے ہیں۔',

      dataRetention: 'ہم ڈیٹا کتنی دیر رکھتے ہیں',
      dataRetentionText: 'ہم آپ کا ڈیٹا رکھتے ہیں:',
      dataRetentionList:
        '• اکاؤنٹ کا ڈیٹا اور آپ کا مواد: جب تک آپ کا اکاؤنٹ موجود ہے\n• اکاؤنٹ حذف کرنے کے بعد: لائیو ڈیٹا بیس سے فوراً ہٹا دیا جاتا ہے\n• رضامندی کے ریکارڈ: جب تک رضامندی ثابت کرنے کے لیے ضروری ہوں\n• وہ ڈیٹا جو قانون کے تحت رکھنا لازم ہے: قانونی مدت ختم ہونے تک\n• بیک اپ: ہم ہر رات ڈیٹا بیس اور درج کاروباروں اور اقدامات کی تصاویر کا بیک اپ جرمنی کے شہر نیورمبرگ میں Hetzner پر اپنے سرور پر لیتے ہیں، اور انہیں اپنے زیرِ اختیار کسی ڈیوائس پر بھی کاپی کر سکتے ہیں۔ ہر بیک اپ عام طور پر 14 دن رکھا جاتا ہے، پھر حذف کر دیا جاتا ہے۔ اگر رات کا بیک اپ ناکام ہو جائے تو پرانے بیک اپ اگلے کامیاب بیک اپ تک رکھے جاتے ہیں، اس لیے وہ زیادہ دیر رہ سکتے ہیں\n• انکرپشن: ڈیٹا بیس کے بیک اپ محفوظ کرنے سے پہلے انکرپٹ کیے جاتے ہیں۔ انہیں ڈی کرپٹ کرنے کی کلید سرور سے الگ رکھی جاتی ہے اور کبھی سرور پر محفوظ نہیں کی جاتی\n• بیک اپ میں حذف شدہ ڈیٹا: اکاؤنٹ حذف کرنے یا ڈیٹا حذف کرنے کی درخواست کے بعد، ڈیٹا لائیو ڈیٹا بیس سے فوراً ہٹا دیا جاتا ہے۔ ڈیٹا بیک اپ سے اس وقت ختم ہو جاتا ہے جب اسے رکھنے والا آخری بیک اپ حذف ہو جائے، عام طور پر 14 دن بعد۔ سروس سے ہٹائی گئی تصاویر ہٹائے جانے کے بعد عام طور پر مزید 14 دن بیک اپ میں رہتی ہیں، پھر حذف کر دی جاتی ہیں',

      security: 'سیکیورٹی',
      securityText: 'ہم آپ کے ڈیٹا کی حفاظت ان طریقوں سے کرتے ہیں:',
      securityList:
        '• منتقلی کے دوران انکرپشن (HTTPS/TLS)\n• ذخیرہ شدہ ڈیٹا کی انکرپشن (ڈیٹا بیس انکرپشن)\n• Row Level Security (RLS) پالیسیاں\n• رسائی کنٹرول اور تصدیق',

      cookies: 'کوکیز اور مقامی اسٹوریج',
      cookiesText: 'ہم صرف لاگ ان کے لیے ضروری کوکیز استعمال کرتے ہیں:',
      cookiesList:
        '• لاگ ان سیشن کوکیز (لاگ ان رہنے کے لیے ضروری)\n\nہم ٹریکنگ یا اشتہاری کوکیز استعمال نہیں کرتے۔ Plausible کوئی کوکیز نہیں لگاتا۔ آپ کا براؤزر آپ کی زبان اور شہر کا انتخاب، اور ویٹ لسٹ میں شامل ہونے پر آپ کا ای میل اور ویٹ لسٹ ٹوکن، مقامی طور پر محفوظ کرتا ہے تاکہ ایپ انہیں یاد رکھے۔',

      changes: 'اس پالیسی میں تبدیلیاں',
      changesText:
        'جب ہماری سروسز یا قانون بدلتا ہے تو ہم یہ پالیسی اپ ڈیٹ کرتے ہیں۔ اوپر دی گئی تاریخ تازہ ترین ورژن دکھاتی ہے۔ اہم تبدیلیوں کی اطلاع ہم ای میل یا ایپ میں دیتے ہیں۔',

      contact: 'رابطہ',
      contactText: `اپنے ڈیٹا کے بارے میں سوالات یا اپنے حقوق استعمال کرنے کے لیے ${ltr(email)} پر لکھیں۔`,
    },
    ps: {
      title: 'د محرمیت تګلاره',
      lastUpdated: 'وروستی تازه کول: جنوري 2027',
      intro:
        'دا تګلاره په ساده ژبه تشریح کوي چې Ummah Flow کوم شخصي معلومات کاروي، ولې یې کاروي، چېرته ځي او د اروپايي اتحادیې د معلوماتو د ساتنې د عمومي مقرراتو (GDPR) له مخې ستاسو حقونه کوم دي.',

      dataController: 'څوک مسؤل دی',
      dataControllerText: `د معلوماتو مسؤل ${ltr(name)}، ${ltr(LEGAL_ADDRESS_LINE)}، آلمان دی. ${ltr(name)} Ummah Flow د یو شخصي فرد په توګه چلوي. برېښنالیک: ${ltr(email)}، تلیفون: ${ltr(phone)}.`,

      dataCollection: 'موږ کوم معلومات کاروو',
      dataCollectionText: 'موږ دا معلومات کاروو:',
      dataCollectionList:
        '• د حساب معلومات: برېښنالیک پته او نوم\n• هغه منځپانګه چې تاسو یې اضافه کوئ: لیستونه، سپارښتنې، نښانې او انځورونه\n• د ژبې او ښار غوره توبونه\n• د ځای لټونونه: هغه ښار یا پته چې تاسو یې لیکئ\n• تخنیکي معلومات: IP پته، د براوزر ډول او د هرې غوښتنې وخت (د امنیت او خدمت د چلولو لپاره)\n• د لیستونو راپورونه: که تاسو ننوتي یاست، ستاسو برېښنالیک تایید شوی وي او ستاسو حساب لږ تر لږه 7 ورځې زوړ وي، کولی شئ د یوه لیست راپور ورکړئ. موږ ستاسو حساب، لیست، دلیل او یادښت ساتو، یوازې یې د لیستونو د څارنې لپاره کاروو (مشروع ګټه، د GDPR ماده 6(1)(f))، او د راپور له تړل کېدو 6 میاشتې وروسته یې ړنګوو',

      legalBasis: 'قانوني بنسټ',
      legalBasisText: 'موږ د GDPR د 6(1) مادې پر دې قانوني بنسټونو تکیه کوو:',
      legalBasisList:
        '• (b) تړون: ستاسو د حساب چلولو او خدمت وړاندې کولو لپاره\n• (f) مشروع ګټه: امنیت، د ناوړه ګټې اخیستنې مخنیوی، باثباته خدمت، نقشې او له کوکیز پرته د لیدونکو احصایې\n• (c) قانوني مکلفیت: کله چې قانون موږ مکلف کړي چې معلومات وساتو یا یې ښکاره کړو\n• (a) رضایت: کله چې موږ یې له تاسو وغواړو؛ تاسو کولی شئ هر وخت یې بیرته واخلئ',

      dataProcessing: 'موږ ستاسو معلومات ولې کاروو',
      dataProcessingText: 'موږ ستاسو معلومات د دې لپاره کاروو:',
      dataProcessingList:
        '• خدمت وړاندې کول او ساتل\n• تاسو ته ننوتل او ستاسو د حساب خوندي ساتل\n• اپلیکیشن ستاسو په ژبه او ستاسو د ښار لپاره ښودل\n• اړین برېښنالیکونه لېږل، لکه د نوم لیکنې تایید او د پټنوم بیا تنظیمول\n• بیک اپونه ساتل، څو خدمت شتون ولري، خوندي پاتې شي او له تېروتنو وروسته بېرته راوګرځول شي (مشروع ګټه، د GDPR 6(1)(f) ماده)\n• د قانوني مکلفیتونو پوره کول',

      thirdParty: 'خدمت وړاندې کوونکي او ستاسو معلومات چېرته ځي',
      thirdPartyText:
        'موږ لاندې خدمت وړاندې کوونکي کاروو. دوی د معلوماتو د پروسس تړون له مخې زموږ په استازیتوب معلومات پروسس کوي، پرته د نقشې له خدماتو چې ستاسو براوزر ورسره مستقیم اړیکه نیسي.',
      thirdPartyList:
        '• Supabase (ډیټابیس، ننوتل، د فایلونو ساتنه): Supabase, Inc.، امریکا. ستاسو معلومات په اروپايي اتحادیه کې (Frankfurt، آلمان) ساتل کېږي. له اروپايي اتحادیې بهر د Supabase کارکوونکي یا فرعي پروسس کوونکي ورته لاسرسی موندلی شي؛ دا لېږدونه د معیاري تړوني بندونو (SCC) پر بنسټ دي. Supabase باید د معلوماتو د سرغړونې په اړه موږ ته په 48 ساعتونو کې خبر راکړي. قانوني بنسټ: د GDPR 6(1)(b) ماده.\n' +
        '• Hetzner Cloud (سرورونه): Hetzner Online GmbH، آلمان. زموږ د اپلیکیشن سرورونه په آلمان کې دي. زموږ بیک اپونه په نورنبرګ، آلمان کې زموږ پر سرور ساتل کېږي. قانوني بنسټ: د GDPR 6(1)(f) ماده.\n' +
        '• Resend (برېښنالیک): یو امریکایي شرکت چې د نوم لیکنې، ننوتلو او خدمت برېښنالیکونه لېږي. برېښنالیکونه د آیرلینډ له لارې لېږل کېږي، خو Resend د برېښنالیک میټاډیټا، لاګونه او د API ریکارډونه په امریکا کې ساتي. لېږد د اروپايي اتحادیې او امریکا د معلوماتو د محرمیت چوکاټ (DPF) او معیاري تړوني بندونو (SCC) پر بنسټ دی. د برېښنالیک پرانیستلو او کلیک تعقیب بند دی. قانوني بنسټ: د GDPR 6(1)(b) ماده.\n' +
        '• Cloudflare (د منځپانګې رسول، DNS، له بریدونو ساتنه): Cloudflare, Inc.، امریکا. Ummah Flow ته هره غوښتنه له Cloudflare څخه تېرېږي، چې ستاسو IP پته او د غوښتنې معلومات ویني. معلومات کېدای شي په امریکا او نورو هېوادونو کې پروسس شي؛ یوازې په اروپايي اتحادیه کې د پروسس هېڅ ژمنه نشته. لېږد د معلوماتو د محرمیت چوکاټ (DPF) پر بنسټ دی، او د بدیل په توګه د معیاري تړوني بندونو (SCC) پر بنسټ. قانوني بنسټ: د GDPR 6(1)(f) ماده.\n' +
        '• Plausible (د لیدونکو احصایې): Plausible Insights OÜ، استونیا (اروپايي اتحادیه)، یا زموږ خپل Plausible نصب. Plausible هېڅ کوکیز نه ږدي، IP پتې نه ساتي او د کاروونکو پروفایلونه نه جوړوي. ناپېژندل شوي ټولټال شمېري: زموږ پاڼو ته لیدنې، دا چې ځینې تڼۍ څو ځله فشار شوي (د یو خدمت ورکوونکي د زنګ، ویب پاڼې او انسټاګرام تڼۍ، او په پیل پاڼه کې د نوم لیکنې تڼۍ)، او دا چې د یو ورکوونکي پروفایل څو ځله بشپړ شوی. هره شمېرنه د هغې پاڼې سره ثبتېږي چې پکې پېښه شوې، او چېرې چې اړینه وي د تڼۍ ډول یا موقعیت، د ورکوونکي ښار، یا دا چې ټیلیفون شمېره یا ویب پاڼه ورکړل شوې که نه. له دې څخه هېڅ یو له کوم کس سره نه تړل کېږي. قانوني بنسټ: د GDPR 6(1)(f) ماده.\n' +
        '• د OpenStreetMap نقشې (tile.openstreetmap.de، چې FOSSGIS e.V.، آلمان یې چلوي): ستاسو براوزر د نقشې انځورونه مستقیم له دې سرور څخه راوړي، چې ستاسو IP پته ترلاسه کوي. قانوني بنسټ: د GDPR 6(1)(f) ماده.\n' +
        '• د OpenStreetMap لټون (nominatim.openstreetmap.org، چې OpenStreetMap Foundation، بریتانیا یې چلوي): کله چې تاسو د یوې پتې یا ښار لټون کوئ، ستاسو براوزر ستاسو IP پته او هغه متن چې تاسو یې لیکئ دې سرور ته لېږي. بریتانیا ته د اروپايي اتحادیې د کفایت پرېکړه شته. قانوني بنسټ: د GDPR 6(1)(f) ماده.\n' +
        '• پوش خبرتیاوې (اختیاري): که تاسو خبرتیاوو ته اجازه ورکړئ، ستاسو براوزر یوه پوش پته جوړوي چې موږ یې ستاسو له حساب سره ساتو، د ستاسو د براوزر یوزر ایجنټ (د براوزر نوم او نسخه)، پلیټفارم او د براوزر ژبې سره یوځای. پیغامونه ستاسو د براوزر جوړوونکي د پوش خدمت (لکه Google، Mozilla یا Apple) له لارې رسول کېږي، چې کېدای شي دا پته په امریکا کې پروسس کړي؛ Google او Apple د اروپايي اتحادیې او امریکا د معلوماتو د محرمیت چوکاټ (DPF) لاندې تصدیق شوي دي. تاسو کولی شئ هر وخت په خپل براوزر کې خبرتیاوې بندې کړئ. قانوني بنسټ: رضایت، د GDPR 6(1)(a) ماده.',

      userRights: 'ستاسو حقونه',
      userRightsText: 'تاسو دا حقونه لرئ:',
      userRightsList:
        '• خپلو معلوماتو ته لاسرسی (د GDPR 15 ماده)\n• د ناسمو معلوماتو سمول (16 ماده)\n• د خپلو معلوماتو ړنګول (17 ماده)\n• د پروسس محدودول (18 ماده)\n• خپل معلومات د ماشین لخوا د لوستلو وړ بڼه کې ترلاسه کول (20 ماده)\n• پر مشروع ګټې ولاړ پروسس باندې اعتراض (21 ماده)\n• هر وخت د راتلونکي لپاره د رضایت بیرته اخیستل\n• د معلوماتو د ساتنې ادارې ته شکایت، د بېلګې په توګه LfDI Baden-Württemberg (د باډن ورټمبرګ ایالت د معلوماتو د ساتنې او د معلوماتو د آزادۍ کمېشنر)',
      userRightsExport: 'تاسو کولی شئ خپل معلومات د پروفایل له تنظیماتو څخه ډاونلوډ کړئ.',

      dataRetention: 'موږ معلومات څومره وخت ساتو',
      dataRetentionText: 'موږ ستاسو معلومات ساتو:',
      dataRetentionList:
        '• د حساب معلومات او ستاسو منځپانګه: تر هغه چې ستاسو حساب شتون ولري\n• د حساب له ړنګولو وروسته: سمدستي له ژوندي ډیټابیس څخه لرې کېږي\n• د رضایت ریکارډونه: تر هغه چې د رضایت د ثبوت لپاره اړین وي\n• هغه معلومات چې قانون یې ساتل لازمي کوي: د قانوني مودې تر پایه\n• بیک اپونه: هره شپه موږ ډیټابیس او د لیست شویو کاروبارونو او نوښتونو انځورونه په آلمان کې د نورنبرګ ښار کې د Hetzner پر خپل سرور بیک اپ کوو، او کېدای شي یې په داسې وسیله هم کاپي کړو چې زموږ تر واک لاندې وي. هر بیک اپ معمولاً 14 ورځې ساتو، بیا یې ړنګوو. که د شپې بیک اپ ناکام شي، زاړه بیک اپونه تر بل بریالي بیک اپ پورې ساتل کېږي، نو کېدای شي ډېر وخت پاتې شي\n• رمزي کول: د ډیټابیس بیک اپونه له ساتلو مخکې رمزي کېږي. د خلاصولو کیلي یې له سرور څخه جلا ساتل کېږي او هېڅکله پر سرور نه ساتل کېږي\n• په بیک اپونو کې ړنګ شوي معلومات: وروسته له دې چې خپل حساب ړنګ کړئ یا د معلوماتو د ړنګولو غوښتنه وکړئ، معلومات سمدستي له ژوندي ډیټابیس څخه لرې کېږي. له بیک اپونو څخه هغه وخت ورکېږي چې هغه وروستی بیک اپ ړنګ شي چې دا پکې دي، معمولاً 14 ورځې وروسته. له خدمت څخه لرې شوي انځورونه له لرې کېدو وروسته معمولاً نور 14 ورځې په بیک اپ کې پاتې کېږي، بیا ړنګېږي',

      security: 'امنیت',
      securityText: 'موږ ستاسو معلومات په دې ډول ساتو:',
      securityList:
        '• د لېږد پر مهال کوډ کول (HTTPS/TLS)\n• د ساتنې پر مهال کوډ کول (د ډیټابیس کوډ کول)\n• Row Level Security (RLS) تګلارې\n• د لاسرسي کنټرول او تصدیق',

      cookies: 'کوکیز او محلي ساتنه',
      cookiesText: 'موږ یوازې هغه کوکیز کاروو چې د ننوتلو لپاره اړین دي:',
      cookiesList:
        '• د ننوتلو د ناستې کوکیز (د ننوتلي پاتې کېدو لپاره اړین)\n\nموږ د تعقیب یا اعلاناتو کوکیز نه کاروو. Plausible هېڅ کوکیز نه ږدي. ستاسو براوزر ستاسو د ژبې او ښار انتخاب، او که د انتظار لیست سره یوځای شئ ستاسو برېښنالیک او د انتظار لیست ټوکن، په محلي ډول ساتي ترڅو اپلیکیشن یې په یاد ولري.',

      changes: 'په دې تګلاره کې بدلونونه',
      changesText:
        'کله چې زموږ خدمات یا قانون بدل شي، موږ دا تګلاره تازه کوو. پورته نېټه وروستۍ نسخه ښيي. د مهمو بدلونونو په اړه موږ تاسو ته د برېښنالیک یا اپلیکیشن له لارې خبر درکوو.',

      contact: 'اړیکه',
      contactText: `د خپلو معلوماتو په اړه د پوښتنو یا د خپلو حقونو د کارولو لپاره ${ltr(email)} ته ولیکئ.`,
    },
  };

  const langContent = content[language] || content.en;

  return (
    <ScrollablePageLayout>
      {/* Phone only: on desktop it is in the footer (DesktopFooter, #1147). */}
      <PageHeader
        className={cn('md:z-[100] [&>div]:md:max-w-full [&>div]:md:px-0')}
        rightContent={<LanguageSwitcher className="ms-3 md:hidden" />}
        title={langContent.title}
        variant="back-and-title"
        onBack={goBack}
      />

      {/* md:pt-20 clears the PageHeader title row (24px + 48px + 8px) pinned under the desktop header. */}
      <PageContent
        className={cn('sm:mx-auto sm:max-w-[640px] sm:px-6 md:px-8 md:pt-20')}
        maxWidth="full"
        paddingBottom="pb-12"
        paddingX="px-6 sm:px-0"
      >
        <ContentSection>
          <div className="prose prose-sm max-w-none">
            <p className="mb-6 text-sm text-content-muted">{langContent.lastUpdated}</p>

            <p className="mb-6 text-base leading-6 text-content">{langContent.intro}</p>

            <h2 className="mb-4 mt-8 text-lg font-semibold text-content-heading">
              {langContent.dataController}
            </h2>
            <p className="mb-6 text-base leading-6 text-content">
              {langContent.dataControllerText}
            </p>

            <h2 className="mb-4 mt-8 text-lg font-semibold text-content-heading">
              {langContent.dataCollection}
            </h2>
            <p className="mb-4 text-base leading-6 text-content">
              {langContent.dataCollectionText}
            </p>
            <ul className="mb-6 list-inside list-disc space-y-2 rounded-lg bg-neutral-muted p-4 text-base text-content">
              {renderList(langContent.dataCollectionList)}
            </ul>

            <h2 className="mb-4 mt-8 text-lg font-semibold text-content-heading">
              {langContent.legalBasis}
            </h2>
            <p className="mb-4 text-base leading-6 text-content">{langContent.legalBasisText}</p>
            <ul className="mb-6 list-inside list-disc space-y-2 rounded-lg bg-neutral-muted p-4 text-base text-content">
              {renderList(langContent.legalBasisList)}
            </ul>

            <h2 className="mb-4 mt-8 text-lg font-semibold text-content-heading">
              {langContent.dataProcessing}
            </h2>
            <p className="mb-4 text-base leading-6 text-content">
              {langContent.dataProcessingText}
            </p>
            <ul className="mb-6 list-inside list-disc space-y-2 rounded-lg bg-neutral-muted p-4 text-base text-content">
              {renderList(langContent.dataProcessingList)}
            </ul>

            <h2 className="mb-4 mt-8 text-lg font-semibold text-content-heading">
              {langContent.thirdParty}
            </h2>
            <p className="mb-4 text-base leading-6 text-content">{langContent.thirdPartyText}</p>
            <ul className="mb-6 list-inside list-disc space-y-2 rounded-lg bg-neutral-muted p-4 text-base text-content">
              {renderList(langContent.thirdPartyList)}
            </ul>
            <h2 className="mb-4 mt-8 text-lg font-semibold text-content-heading">
              {langContent.userRights}
            </h2>
            <p className="mb-4 text-base leading-6 text-content">{langContent.userRightsText}</p>
            <ul className="mb-4 list-inside list-disc space-y-2 rounded-lg bg-neutral-muted p-4 text-base text-content">
              {renderList(langContent.userRightsList)}
            </ul>
            <p className="mb-6 text-base leading-6 text-content">{langContent.userRightsExport}</p>

            <h2 className="mb-4 mt-8 text-lg font-semibold text-content-heading">
              {langContent.dataRetention}
            </h2>
            <p className="mb-4 text-base leading-6 text-content">{langContent.dataRetentionText}</p>
            <ul className="mb-6 list-inside list-disc space-y-2 rounded-lg bg-neutral-muted p-4 text-base text-content">
              {renderList(langContent.dataRetentionList)}
            </ul>

            <h2 className="mb-4 mt-8 text-lg font-semibold text-content-heading">
              {langContent.security}
            </h2>
            <p className="mb-4 text-base leading-6 text-content">{langContent.securityText}</p>
            <ul className="mb-6 list-inside list-disc space-y-2 rounded-lg bg-neutral-muted p-4 text-base text-content">
              {renderList(langContent.securityList)}
            </ul>

            <h2 className="mb-4 mt-8 text-lg font-semibold text-content-heading">
              {langContent.cookies}
            </h2>
            <p className="mb-4 text-base leading-6 text-content">{langContent.cookiesText}</p>
            <div className="mb-6 rounded-lg bg-neutral-muted p-4">
              {(() => {
                const parts = langContent.cookiesList.split('\n\n');
                const listItems = parts[0];
                const additionalText = parts[1];
                return (
                  <>
                    <ul className="list-inside list-disc space-y-2 text-base text-content">
                      {renderList(listItems)}
                    </ul>
                    {additionalText && (
                      <p className="mt-4 text-base leading-6 text-content">
                        {additionalText.trim()}
                      </p>
                    )}
                  </>
                );
              })()}
            </div>

            <h2 className="mb-4 mt-8 text-lg font-semibold text-content-heading">
              {langContent.changes}
            </h2>
            <p className="mb-6 text-base leading-6 text-content">{langContent.changesText}</p>

            <h2 className="mb-4 mt-8 text-lg font-semibold text-content-heading">
              {langContent.contact}
            </h2>
            <p className="mb-6 text-base leading-6 text-content">{langContent.contactText}</p>
          </div>
        </ContentSection>
      </PageContent>
    </ScrollablePageLayout>
  );
}
