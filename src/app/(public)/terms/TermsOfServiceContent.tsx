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

export function TermsOfServiceContent() {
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

  const { name, email } = LEGAL_OPERATOR;

  // Terms of Service content in all languages
  const content: Record<string, Record<string, string>> = {
    en: {
      title: 'Terms of Service',
      lastUpdated: 'Last updated: January 2027',
      intro:
        'Welcome to Ummah Flow. By accessing or using our platform, you agree to be bound by these Terms of Service. Please read them carefully.',

      operator: 'Operator',
      operatorText: `Ummah Flow is run by ${name} as a private individual, ${LEGAL_ADDRESS_LINE}, Germany. Full details are in the Legal Notice.`,

      halal: 'Halal information',
      halalText:
        'Ummah Flow is a directory. Halal status, certificates and other details about listings come from providers, users and public sources. We do not certify, inspect or guarantee that any provider, product or dish is halal. Check with the provider or the certifying body before you rely on it.',

      report: 'Reporting illegal or incorrect content',
      reportText: `Signed-in users with a confirmed email and an account at least 7 days old can report a listing with the "Report this listing" button on its page. Anyone, signed in or not, can also report by email. To report illegal or incorrect content, including wrong halal information, email ${email} with the page link and the reason. We review every report and remove or correct content that is illegal or breaks these terms.`,

      acceptance: 'Acceptance of Terms',
      acceptanceText:
        'By creating an account, accessing, or using Ummah Flow, you acknowledge that you have read, understood, and agree to be bound by these Terms of Service and our Privacy Policy. If you do not agree, please do not use our services.',

      ageRequirement: 'Age Requirement',
      ageRequirementText:
        'You must be at least 16 years old to use Ummah Flow. By using our services, you represent and warrant that you are at least 16 years of age. If you are under 16, you may not use our services.',

      account: 'Account Responsibilities',
      accountText: 'When you create an account, you agree to:',
      accountList:
        '• Provide accurate, current, and complete information\n• Maintain and update your information as necessary\n• Keep your password secure and confidential\n• Notify us immediately of any unauthorized use\n• Be responsible for all activities under your account',

      acceptableUse: 'Acceptable Use Policy',
      acceptableUseText:
        'You agree to use Ummah Flow only for lawful purposes and in accordance with Islamic values. You agree NOT to:',
      acceptableUseList:
        '• Post false, misleading, or fraudulent information\n• Violate any applicable laws or regulations\n• Infringe on intellectual property rights\n• Harass, abuse, or harm other users\n• Post content that is haram (prohibited in Islam)\n• Use automated systems to access the platform\n• Interfere with platform security or functionality',

      content: 'User Content',
      contentText:
        'You retain ownership of content you create and share on Ummah Flow. By posting content, you grant us a license to:',
      contentList:
        '• Display and distribute your content on the platform\n• Use your content to provide and improve our services\n• Store and backup your content\n\nYou are solely responsible for your content and must ensure it complies with these Terms.',

      intellectualProperty: 'Intellectual Property',
      intellectualPropertyText:
        'Ummah Flow and its original content, features, and functionality belong to the operator and are protected by international copyright, trademark, and other intellectual property laws. You may not reproduce, distribute, or create derivative works without our written permission.',

      termination: 'Account Termination',
      terminationText: 'We reserve the right to suspend or terminate your account if you:',
      terminationList:
        '• Violate these Terms of Service\n• Engage in fraudulent or illegal activity\n• Abuse or harm other users\n• Post prohibited content\n\nYou may also delete your account at any time through your profile settings. Account deletion is permanent and cannot be undone.',

      liability: 'Limitation of Liability',
      liabilityText:
        'Ummah Flow is provided "as is" without warranties of any kind. We do not guarantee that the platform will be uninterrupted, secure, or error-free. To the maximum extent permitted by law, we are not liable for any indirect, incidental, or consequential damages arising from your use of the platform.',

      changes: 'Changes to Terms',
      changesText:
        'We may update these Terms of Service from time to time. We will notify you of material changes by email or through our platform. Continued use of our services after changes constitutes acceptance of the new terms. The "Last updated" date indicates when these terms were last revised.',

      governingLaw: 'Governing Law',
      governingLawText:
        'These Terms of Service are governed by the laws of Germany and the European Union. Any disputes will be resolved in the courts of Germany.',

      contact: 'Contact Us',
      contactText: `If you have questions about these Terms of Service, please contact us at ${email}.`,
    },
    de: {
      title: 'Allgemeine Geschäftsbedingungen',
      // Phone top bar only: the full title cannot break at 360 px beside the switcher.
      shortTitle: 'AGB',
      lastUpdated: 'Zuletzt aktualisiert: Januar 2027',
      intro:
        'Willkommen bei Ummah Flow. Durch den Zugriff auf oder die Nutzung unserer Plattform stimmen Sie diesen Allgemeinen Geschäftsbedingungen zu. Bitte lesen Sie sie sorgfältig.',

      operator: 'Betreiber',
      operatorText: `Ummah Flow wird von ${name} als Privatperson betrieben, ${LEGAL_ADDRESS_LINE}, Deutschland. Alle Angaben finden Sie im Impressum.`,

      halal: 'Halal-Angaben',
      halalText:
        'Ummah Flow ist ein Verzeichnis. Halal-Status, Zertifikate und andere Angaben zu Einträgen stammen von Anbietern, Nutzern und öffentlichen Quellen. Wir zertifizieren, prüfen oder garantieren nicht, dass ein Anbieter, Produkt oder Gericht halal ist. Fragen Sie beim Anbieter oder bei der Zertifizierungsstelle nach, bevor Sie sich darauf verlassen.',

      report: 'Rechtswidrige oder falsche Inhalte melden',
      reportText: `Angemeldete Nutzer mit bestätigter E-Mail-Adresse und einem mindestens 7 Tage alten Konto können einen Eintrag über die Schaltfläche „Eintrag melden“ auf seiner Seite melden. Alle, ob angemeldet oder nicht, können auch per E-Mail melden. Um rechtswidrige oder falsche Inhalte zu melden, auch falsche Halal-Angaben, schreiben Sie an ${email} mit dem Link zur Seite und dem Grund. Wir prüfen jede Meldung und entfernen oder korrigieren Inhalte, die rechtswidrig sind oder gegen diese Bedingungen verstoßen.`,

      acceptance: 'Annahme der Bedingungen',
      acceptanceText:
        'Durch die Erstellung eines Kontos, den Zugriff auf oder die Nutzung von Ummah Flow bestätigen Sie, dass Sie diese Allgemeinen Geschäftsbedingungen und unsere Datenschutzrichtlinie gelesen, verstanden haben und ihnen zustimmen. Wenn Sie nicht einverstanden sind, nutzen Sie bitte unsere Dienste nicht.',

      ageRequirement: 'Altersanforderung',
      ageRequirementText:
        'Sie müssen mindestens 16 Jahre alt sein, um Ummah Flow zu nutzen. Durch die Nutzung unserer Dienste erklären und garantieren Sie, dass Sie mindestens 16 Jahre alt sind. Wenn Sie unter 16 sind, dürfen Sie unsere Dienste nicht nutzen.',

      account: 'Kontoverantwortlichkeiten',
      accountText: 'Wenn Sie ein Konto erstellen, stimmen Sie zu:',
      accountList:
        '• Genaue, aktuelle und vollständige Informationen bereitzustellen\n• Ihre Informationen bei Bedarf zu aktualisieren\n• Ihr Passwort sicher und vertraulich zu halten\n• Uns sofort über unbefugte Nutzung zu benachrichtigen\n• Für alle Aktivitäten unter Ihrem Konto verantwortlich zu sein',

      acceptableUse: 'Nutzungsrichtlinie',
      acceptableUseText:
        'Sie stimmen zu, Ummah Flow nur für rechtmäßige Zwecke und im Einklang mit islamischen Werten zu nutzen. Sie stimmen zu, NICHT:',
      acceptableUseList:
        '• Falsche, irreführende oder betrügerische Informationen zu veröffentlichen\n• Geltende Gesetze oder Vorschriften zu verletzen\n• Geistige Eigentumsrechte zu verletzen\n• Andere Benutzer zu belästigen, zu missbrauchen oder zu schädigen\n• Inhalte zu veröffentlichen, die haram sind (im Islam verboten)\n• Automatisierte Systeme zur Nutzung der Plattform zu verwenden\n• Die Plattformsicherheit oder Funktionalität zu beeinträchtigen',

      content: 'Benutzerinhalte',
      contentText:
        'Sie behalten das Eigentum an Inhalten, die Sie auf Ummah Flow erstellen und teilen. Durch das Veröffentlichen von Inhalten gewähren Sie uns eine Lizenz zum:',
      contentList:
        '• Anzeigen und Verteilen Ihrer Inhalte auf der Plattform\n• Verwenden Ihrer Inhalte zur Bereitstellung und Verbesserung unserer Dienste\n• Speichern und Sichern Ihrer Inhalte\n\nSie sind allein verantwortlich für Ihre Inhalte und müssen sicherstellen, dass sie diesen Bedingungen entsprechen.',

      intellectualProperty: 'Geistiges Eigentum',
      intellectualPropertyText:
        'Ummah Flow und seine ursprünglichen Inhalte, Funktionen und Funktionalität gehören dem Betreiber und sind durch internationale Urheberrechts-, Marken- und andere Gesetze zum geistigen Eigentum geschützt. Sie dürfen keine Vervielfältigungen, Verteilungen oder abgeleitete Werke ohne unsere schriftliche Genehmigung erstellen.',

      termination: 'Kontokündigung',
      terminationText:
        'Wir behalten uns das Recht vor, Ihr Konto zu sperren oder zu kündigen, wenn Sie:',
      terminationList:
        '• Diese Allgemeinen Geschäftsbedingungen verletzen\n• An betrügerischen oder illegalen Aktivitäten teilnehmen\n• Andere Benutzer missbrauchen oder schädigen\n• Verbotene Inhalte veröffentlichen\n\nSie können Ihr Konto auch jederzeit über Ihre Profileinstellungen löschen. Die Kontolöschung ist dauerhaft und kann nicht rückgängig gemacht werden.',

      liability: 'Haftungsbeschränkung',
      liabilityText:
        'Ummah Flow wird "wie besehen" ohne Gewährleistungen jeglicher Art bereitgestellt. Wir garantieren nicht, dass die Plattform unterbrechungsfrei, sicher oder fehlerfrei ist. Im gesetzlich zulässigen Umfang haften wir nicht für indirekte, zufällige oder Folgeschäden, die aus Ihrer Nutzung der Plattform entstehen.',

      changes: 'Änderungen der Bedingungen',
      changesText:
        'Wir können diese Allgemeinen Geschäftsbedingungen von Zeit zu Zeit aktualisieren. Wir werden Sie über wesentliche Änderungen per E-Mail oder über unsere Plattform informieren. Die fortgesetzte Nutzung unserer Dienste nach Änderungen stellt eine Annahme der neuen Bedingungen dar. Das Datum "Zuletzt aktualisiert" zeigt an, wann diese Bedingungen zuletzt überarbeitet wurden.',

      governingLaw: 'Geltendes Recht',
      governingLawText:
        'Diese Allgemeinen Geschäftsbedingungen unterliegen dem Recht Deutschlands und der Europäischen Union. Streitigkeiten werden vor den Gerichten Deutschlands beigelegt.',

      contact: 'Kontaktieren Sie uns',
      contactText: `Wenn Sie Fragen zu diesen Allgemeinen Geschäftsbedingungen haben, kontaktieren Sie uns bitte unter ${email}.`,
    },
    ar: {
      title: 'شروط الخدمة',
      lastUpdated: 'آخر تحديث: يناير 2027',
      intro:
        'مرحبًا بك في Ummah Flow. من خلال الوصول إلى منصتنا أو استخدامها، فإنك توافق على الالتزام بشروط الخدمة هذه. يرجى قراءتها بعناية.',

      operator: 'المشغّل',
      operatorText: `يدير ${ltr(name)} منصة Ummah Flow بصفته فردًا، ${ltr(LEGAL_ADDRESS_LINE)}، ألمانيا. التفاصيل الكاملة في صفحة البيانات القانونية.`,

      halal: 'معلومات الحلال',
      halalText:
        'Ummah Flow دليل. تأتي حالة الحلال والشهادات والتفاصيل الأخرى عن القوائم من مقدمي الخدمات والمستخدمين والمصادر العامة. نحن لا نصدر شهادات حلال ولا نفحص ولا نضمن أن أي مقدم خدمة أو منتج أو طبق حلال. تحقق من مقدم الخدمة أو جهة الاعتماد قبل الاعتماد على ذلك.',

      report: 'الإبلاغ عن محتوى غير قانوني أو غير صحيح',
      reportText: `يمكن للمستخدمين المسجلين الذين لديهم بريد إلكتروني مؤكد وحساب عمره 7 أيام على الأقل الإبلاغ عن إدراج عبر زر «الإبلاغ عن هذا الإدراج» في صفحته. ويمكن للجميع، سواء كانوا مسجلين أم لا، الإبلاغ أيضًا عبر البريد الإلكتروني. للإبلاغ عن محتوى غير قانوني أو غير صحيح، بما في ذلك معلومات حلال خاطئة، راسلنا على ${ltr(email)} مع رابط الصفحة والسبب. نراجع كل بلاغ ونزيل أو نصحح المحتوى غير القانوني أو المخالف لهذه الشروط.`,

      acceptance: 'قبول الشروط',
      acceptanceText:
        'من خلال إنشاء حساب أو الوصول إلى Ummah Flow أو استخدامه، فإنك تقر بأنك قد قرأت وفهمت وتوافق على الالتزام بشروط الخدمة هذه وسياسة الخصوصية الخاصة بنا. إذا كنت لا توافق، يرجى عدم استخدام خدماتنا.',

      ageRequirement: 'متطلبات العمر',
      ageRequirementText:
        'يجب أن تكون على الأقل 16 عامًا لاستخدام Ummah Flow. باستخدام خدماتنا، فإنك تمثل وتضمن أنك تبلغ من العمر 16 عامًا على الأقل. إذا كنت تحت 16 عامًا، فلا يجوز لك استخدام خدماتنا.',

      account: 'مسؤوليات الحساب',
      accountText: 'عند إنشاء حساب، فإنك توافق على:',
      accountList:
        '• تقديم معلومات دقيقة وحديثة وكاملة\n• الحفاظ على معلوماتك وتحديثها حسب الحاجة\n• الحفاظ على كلمة المرور الخاصة بك آمنة وسرية\n• إخطارنا فورًا بأي استخدام غير مصرح به\n• أن تكون مسؤولاً عن جميع الأنشطة تحت حسابك',

      acceptableUse: 'سياسة الاستخدام المقبول',
      acceptableUseText:
        'أنت توافق على استخدام Ummah Flow فقط للأغراض القانونية ووفقًا للقيم الإسلامية. أنت توافق على عدم:',
      acceptableUseList:
        '• نشر معلومات كاذبة أو مضللة أو احتيالية\n• انتهاك أي قوانين أو لوائح سارية\n• انتهاك حقوق الملكية الفكرية\n• مضايقة أو إساءة أو إيذاء المستخدمين الآخرين\n• نشر محتوى حرام (محظور في الإسلام)\n• استخدام أنظمة آلية للوصول إلى المنصة\n• التدخل في أمان أو وظائف المنصة',

      content: 'محتوى المستخدم',
      contentText:
        'أنت تحتفظ بملكية المحتوى الذي تنشئه وتشاركه على Ummah Flow. من خلال نشر المحتوى، فإنك تمنحنا ترخيصًا لـ:',
      contentList:
        '• عرض وتوزيع محتواك على المنصة\n• استخدام محتواك لتقديم وتحسين خدماتنا\n• تخزين ونسخ احتياطي لمحتواك\n\nأنت وحدك مسؤول عن محتواك ويجب أن تتأكد من أنه يتوافق مع هذه الشروط.',

      intellectualProperty: 'الملكية الفكرية',
      intellectualPropertyText:
        'Ummah Flow ومحتواه الأصلي وميزاته ووظائفه مملوكة للمشغّل ومحمية بموجب قوانين حقوق النشر والعلامات التجارية والملكية الفكرية الدولية الأخرى. لا يجوز لك إعادة إنتاج أو توزيع أو إنشاء أعمال مشتقة دون إذننا الكتابي.',

      termination: 'إنهاء الحساب',
      terminationText: 'نحتفظ بالحق في تعليق أو إنهاء حسابك إذا كنت:',
      terminationList:
        '• تنتهك شروط الخدمة هذه\n• تشارك في أنشطة احتيالية أو غير قانونية\n• تسيء أو تؤذي المستخدمين الآخرين\n• تنشر محتوى محظور\n\nيمكنك أيضًا حذف حسابك في أي وقت من خلال إعدادات الملف الشخصي. حذف الحساب دائم ولا يمكن التراجع عنه.',

      liability: 'تحديد المسؤولية',
      liabilityText:
        'يتم توفير Ummah Flow "كما هو" دون ضمانات من أي نوع. لا نضمن أن المنصة ستكون غير منقطعة أو آمنة أو خالية من الأخطاء. إلى أقصى حد يسمح به القانون، نحن لسنا مسؤولين عن أي أضرار غير مباشرة أو عرضية أو تبعية ناتجة عن استخدامك للمنصة.',

      changes: 'التغييرات على الشروط',
      changesText:
        'قد نحدث شروط الخدمة هذه من وقت لآخر. سنخطرك بالتغييرات الجوهرية عبر البريد الإلكتروني أو من خلال منصتنا. الاستمرار في استخدام خدماتنا بعد التغييرات يشكل قبول الشروط الجديدة. يشير تاريخ "آخر تحديث" إلى آخر مراجعة لهذه الشروط.',

      governingLaw: 'القانون الحاكم',
      governingLawText:
        'تخضع شروط الخدمة هذه لقوانين ألمانيا والاتحاد الأوروبي. سيتم حل أي نزاعات في محاكم ألمانيا.',

      contact: 'اتصل بنا',
      contactText: `إذا كان لديك أسئلة حول شروط الخدمة هذه، يرجى الاتصال بنا على ${ltr(email)}.`,
    },
    tr: {
      title: 'Hizmet Şartları',
      lastUpdated: 'Son güncelleme: Ocak 2027',
      intro:
        "Ummah Flow'a hoş geldiniz. Platformumuza erişerek veya kullanarak bu Hizmet Şartlarına bağlı kalmayı kabul edersiniz. Lütfen dikkatle okuyun.",

      operator: 'İşletmeci',
      operatorText: `Ummah Flow, ${name} tarafından bireysel olarak işletilir, ${LEGAL_ADDRESS_LINE}, Almanya. Tüm bilgiler Yasal Bildirim sayfasındadır.`,

      halal: 'Helal bilgileri',
      halalText:
        'Ummah Flow bir rehberdir. Kayıtlara ilişkin helal durumu, sertifikalar ve diğer bilgiler sağlayıcılardan, kullanıcılardan ve kamuya açık kaynaklardan gelir. Hiçbir sağlayıcının, ürünün veya yemeğin helal olduğunu sertifikalandırmıyor, denetlemiyor veya garanti etmiyoruz. Bu bilgilere güvenmeden önce sağlayıcıya veya sertifika kuruluşuna danışın.',

      report: 'Yasa dışı veya yanlış içeriği bildirme',
      reportText: `E-postası onaylı ve hesabı en az 7 günlük olan giriş yapmış kullanıcılar bir ilanı, sayfasındaki "Bu ilanı bildir" düğmesiyle bildirebilir. Giriş yapmış olsun ya da olmasın herkes e-postayla da bildirebilir. Yanlış helal bilgileri dahil yasa dışı veya yanlış içeriği bildirmek için sayfa bağlantısı ve nedeniyle birlikte ${email} adresine yazın. Her bildirimi inceler, yasa dışı olan veya bu şartları ihlal eden içeriği kaldırır ya da düzeltiriz.`,

      acceptance: 'Şartların Kabulü',
      acceptanceText:
        "Bir hesap oluşturarak, Ummah Flow'a erişerek veya kullanarak, bu Hizmet Şartlarını ve Gizlilik Politikamızı okuduğunuzu, anladığınızı ve bunlara bağlı kalmayı kabul ettiğinizi onaylarsınız. Katılmıyorsanız, lütfen hizmetlerimizi kullanmayın.",

      ageRequirement: 'Yaş Gereksinimi',
      ageRequirementText:
        "Ummah Flow'u kullanmak için en az 16 yaşında olmalısınız. Hizmetlerimizi kullanarak, en az 16 yaşında olduğunuzu temsil eder ve garanti edersiniz. 16 yaşın altındaysanız, hizmetlerimizi kullanamazsınız.",

      account: 'Hesap Sorumlulukları',
      accountText: 'Bir hesap oluşturduğunuzda, şunları kabul edersiniz:',
      accountList:
        '• Doğru, güncel ve eksiksiz bilgi sağlamak\n• Bilgilerinizi gerektiğinde güncellemek\n• Şifrenizi güvenli ve gizli tutmak\n• Yetkisiz kullanımı derhal bize bildirmek\n• Hesabınız altındaki tüm faaliyetlerden sorumlu olmak',

      acceptableUse: 'Kabul Edilebilir Kullanım Politikası',
      acceptableUseText:
        "Ummah Flow'u yalnızca yasal amaçlar için ve İslami değerlere uygun olarak kullanmayı kabul edersiniz. Şunları YAPMAYACAĞINIZI kabul edersiniz:",
      acceptableUseList:
        "• Yanlış, yanıltıcı veya dolandırıcı bilgiler yayınlamak\n• Geçerli yasaları veya düzenlemeleri ihlal etmek\n• Fikri mülkiyet haklarını ihlal etmek\n• Diğer kullanıcıları taciz etmek, kötüye kullanmak veya zarar vermek\n• Haram (İslam'da yasak) içerik yayınlamak\n• Platforma erişmek için otomatik sistemler kullanmak\n• Platform güvenliğini veya işlevselliğini bozmak",

      content: 'Kullanıcı İçeriği',
      contentText:
        "Ummah Flow'da oluşturduğunuz ve paylaştığınız içeriğin sahipliğini elinizde tutarsınız. İçerik yayınlayarak bize şu lisansı verirsiniz:",
      contentList:
        '• İçeriğinizi platformda görüntülemek ve dağıtmak\n• İçeriğinizi hizmetlerimizi sağlamak ve iyileştirmek için kullanmak\n• İçeriğinizi depolamak ve yedeklemek\n\nİçeriğinizden yalnızca siz sorumlusunuz ve bunun bu Şartlara uygun olduğundan emin olmalısınız.',

      intellectualProperty: 'Fikri Mülkiyet',
      intellectualPropertyText:
        'Ummah Flow ve orijinal içeriği, özellikleri ve işlevselliği işletmeciye aittir ve uluslararası telif hakkı, marka ve diğer fikri mülkiyet yasalarıyla korunmaktadır. Yazılı iznimiz olmadan kopyalama, dağıtma veya türev eserler oluşturmayabilirsiniz.',

      termination: 'Hesap Sonlandırma',
      terminationText:
        'Şu durumlarda hesabınızı askıya alma veya sonlandırma hakkını saklı tutarız:',
      terminationList:
        '• Bu Hizmet Şartlarını ihlal etmek\n• Dolandırıcı veya yasadışı faaliyetlere katılmak\n• Diğer kullanıcıları kötüye kullanmak veya zarar vermek\n• Yasak içerik yayınlamak\n\nAyrıca hesabınızı profil ayarlarınızdan istediğiniz zaman silebilirsiniz. Hesap silme kalıcıdır ve geri alınamaz.',

      liability: 'Sorumluluk Sınırlaması',
      liabilityText:
        'Ummah Flow "olduğu gibi" herhangi bir garanti olmadan sağlanır. Platformun kesintisiz, güvenli veya hatasız olacağını garanti etmiyoruz. Yasanın izin verdiği azami ölçüde, platformu kullanmanızdan kaynaklanan dolaylı, arızi veya sonuçsal zararlardan sorumlu değiliz.',

      changes: 'Şartlardaki Değişiklikler',
      changesText:
        'Bu Hizmet Şartlarını zaman zaman güncelleyebiliriz. Önemli değişiklikler hakkında size e-posta veya platformumuz aracılığıyla bildirimde bulunacağız. Değişikliklerden sonra hizmetlerimizi kullanmaya devam etmek yeni şartları kabul etmek anlamına gelir. "Son güncelleme" tarihi, bu şartların son ne zaman gözden geçirildiğini gösterir.',

      governingLaw: 'Uygulanacak Hukuk',
      governingLawText:
        'Bu Hizmet Şartları Almanya ve Avrupa Birliği yasalarına tabidir. Herhangi bir anlaşmazlık Almanya mahkemelerinde çözülecektir.',

      contact: 'Bize Ulaşın',
      contactText: `Bu Hizmet Şartları hakkında sorularınız varsa, lütfen ${email} adresinden bizimle iletişime geçin.`,
    },
    ur: {
      title: 'شرائطِ استعمال',
      lastUpdated: 'آخری تازہ کاری: جنوری 2027',
      intro:
        'Ummah Flow میں خوش آمدید۔ ہمارے پلیٹ فارم تک رسائی یا اسے استعمال کر کے آپ ان شرائطِ استعمال کی پابندی پر رضامند ہوتے ہیں۔ براہ کرم انہیں غور سے پڑھیں۔',

      operator: 'چلانے والا',
      operatorText: `Ummah Flow کو ${ltr(name)} ایک نجی فرد کے طور پر چلاتے ہیں، ${ltr(LEGAL_ADDRESS_LINE)}، جرمنی۔ مکمل تفصیلات قانونی معلومات کے صفحے پر ہیں۔`,

      halal: 'حلال معلومات',
      halalText:
        'Ummah Flow ایک ڈائریکٹری ہے۔ فہرستوں کی حلال حیثیت، سرٹیفکیٹس اور دیگر تفصیلات فراہم کنندگان، صارفین اور عوامی ذرائع سے آتی ہیں۔ ہم کسی فراہم کنندہ، پروڈکٹ یا کھانے کے حلال ہونے کی تصدیق، معائنہ یا ضمانت نہیں دیتے۔ اس پر بھروسہ کرنے سے پہلے فراہم کنندہ یا سرٹیفکیشن ادارے سے تصدیق کریں۔',

      report: 'غیر قانونی یا غلط مواد کی اطلاع',
      reportText: `تصدیق شدہ ای میل اور کم از کم 7 دن پرانے اکاؤنٹ والے سائن اِن صارفین کسی لسٹنگ کے صفحے پر "اس لسٹنگ کی رپورٹ کریں" بٹن سے اس کی رپورٹ کر سکتے ہیں۔ ہر کوئی، سائن اِن ہو یا نہ ہو، ای میل کے ذریعے بھی رپورٹ کر سکتا ہے۔ غیر قانونی یا غلط مواد کی اطلاع دینے کے لیے، بشمول غلط حلال معلومات، صفحے کے لنک اور وجہ کے ساتھ ${ltr(email)} پر ای میل کریں۔ ہم ہر اطلاع کا جائزہ لیتے ہیں اور غیر قانونی یا ان شرائط کی خلاف ورزی کرنے والا مواد ہٹاتے یا درست کرتے ہیں۔`,

      acceptance: 'شرائط کی قبولیت',
      acceptanceText:
        'اکاؤنٹ بنا کر، Ummah Flow تک رسائی حاصل کر کے یا اسے استعمال کر کے آپ تسلیم کرتے ہیں کہ آپ نے یہ شرائطِ استعمال اور ہماری رازداری کی پالیسی پڑھ لی ہیں، سمجھ لی ہیں اور ان کی پابندی پر رضامند ہیں۔ اگر آپ متفق نہیں ہیں تو براہ کرم ہماری سروسز استعمال نہ کریں۔',

      ageRequirement: 'عمر کی شرط',
      ageRequirementText:
        'Ummah Flow استعمال کرنے کے لیے آپ کی عمر کم از کم 16 سال ہونی چاہیے۔ ہماری سروسز استعمال کر کے آپ تصدیق کرتے ہیں کہ آپ کی عمر کم از کم 16 سال ہے۔ اگر آپ کی عمر 16 سال سے کم ہے تو آپ ہماری سروسز استعمال نہیں کر سکتے۔',

      account: 'اکاؤنٹ کی ذمہ داریاں',
      accountText: 'اکاؤنٹ بناتے وقت آپ اس بات پر رضامند ہوتے ہیں کہ آپ:',
      accountList:
        '• درست، تازہ اور مکمل معلومات فراہم کریں گے\n• ضرورت کے مطابق اپنی معلومات اپ ڈیٹ رکھیں گے\n• اپنا پاس ورڈ محفوظ اور خفیہ رکھیں گے\n• کسی بھی غیر مجاز استعمال کی فوری اطلاع دیں گے\n• اپنے اکاؤنٹ کے تحت ہونے والی تمام سرگرمیوں کے ذمہ دار ہوں گے',

      acceptableUse: 'قابلِ قبول استعمال کی پالیسی',
      acceptableUseText:
        'آپ Ummah Flow کو صرف قانونی مقاصد کے لیے اور اسلامی اقدار کے مطابق استعمال کرنے پر رضامند ہیں۔ آپ یہ کام نہ کرنے پر رضامند ہیں:',
      acceptableUseList:
        '• جھوٹی، گمراہ کن یا دھوکہ دہی پر مبنی معلومات شائع کرنا\n• کسی بھی قابلِ اطلاق قانون یا ضابطے کی خلاف ورزی کرنا\n• دانشورانہ املاک کے حقوق کی خلاف ورزی کرنا\n• دوسرے صارفین کو ہراساں کرنا، ان سے بدسلوکی کرنا یا نقصان پہنچانا\n• حرام (اسلام میں ممنوع) مواد شائع کرنا\n• پلیٹ فارم تک رسائی کے لیے خودکار نظام استعمال کرنا\n• پلیٹ فارم کی سیکیورٹی یا کارکردگی میں مداخلت کرنا',

      content: 'صارف کا مواد',
      contentText:
        'Ummah Flow پر آپ جو مواد بناتے اور شیئر کرتے ہیں اس کی ملکیت آپ کے پاس رہتی ہے۔ مواد شائع کر کے آپ ہمیں یہ لائسنس دیتے ہیں کہ ہم:',
      contentList:
        '• آپ کا مواد پلیٹ فارم پر دکھائیں اور تقسیم کریں\n• آپ کا مواد اپنی سروسز فراہم کرنے اور بہتر بنانے کے لیے استعمال کریں\n• آپ کا مواد محفوظ کریں اور اس کا بیک اپ رکھیں\n\nاپنے مواد کے صرف آپ ذمہ دار ہیں اور آپ کو یقینی بنانا ہوگا کہ یہ ان شرائط کے مطابق ہو۔',

      intellectualProperty: 'دانشورانہ املاک',
      intellectualPropertyText:
        'Ummah Flow اور اس کا اصل مواد، خصوصیات اور فعالیت چلانے والے کی ملکیت ہیں اور بین الاقوامی کاپی رائٹ، ٹریڈ مارک اور دیگر دانشورانہ املاک کے قوانین کے تحت محفوظ ہیں۔ ہماری تحریری اجازت کے بغیر آپ نقل، تقسیم یا ماخوذ کام نہیں بنا سکتے۔',

      termination: 'اکاؤنٹ کا خاتمہ',
      terminationText: 'ہم آپ کا اکاؤنٹ معطل یا ختم کرنے کا حق رکھتے ہیں اگر آپ:',
      terminationList:
        '• ان شرائطِ استعمال کی خلاف ورزی کریں\n• دھوکہ دہی یا غیر قانونی سرگرمی میں ملوث ہوں\n• دوسرے صارفین سے بدسلوکی کریں یا انہیں نقصان پہنچائیں\n• ممنوعہ مواد شائع کریں\n\nآپ کسی بھی وقت پروفائل کی ترتیبات سے اپنا اکاؤنٹ حذف بھی کر سکتے ہیں۔ اکاؤنٹ کا حذف ہونا مستقل ہے اور واپس نہیں ہو سکتا۔',

      liability: 'ذمہ داری کی حد',
      liabilityText:
        'Ummah Flow کسی بھی قسم کی ضمانت کے بغیر "جیسا ہے" کی بنیاد پر فراہم کیا جاتا ہے۔ ہم ضمانت نہیں دیتے کہ پلیٹ فارم بلا تعطل، محفوظ یا غلطیوں سے پاک ہوگا۔ قانون کی اجازت کی حد تک، ہم پلیٹ فارم کے استعمال سے پیدا ہونے والے کسی بالواسطہ، اتفاقی یا نتیجتاً نقصان کے ذمہ دار نہیں ہیں۔',

      changes: 'شرائط میں تبدیلیاں',
      changesText:
        'ہم وقتاً فوقتاً ان شرائطِ استعمال کو اپ ڈیٹ کر سکتے ہیں۔ اہم تبدیلیوں کی اطلاع ہم ای میل یا پلیٹ فارم کے ذریعے دیں گے۔ تبدیلیوں کے بعد ہماری سروسز کا استعمال جاری رکھنا نئی شرائط کی قبولیت ہے۔ "آخری تازہ کاری" کی تاریخ بتاتی ہے کہ یہ شرائط آخری بار کب تبدیل ہوئیں۔',

      governingLaw: 'نافذ قانون',
      governingLawText:
        'یہ شرائطِ استعمال جرمنی اور یورپی یونین کے قوانین کے تابع ہیں۔ کسی بھی تنازعے کا فیصلہ جرمنی کی عدالتوں میں ہوگا۔',

      contact: 'رابطہ',
      contactText: `ان شرائطِ استعمال کے بارے میں سوالات کے لیے ${ltr(email)} پر رابطہ کریں۔`,
    },
    ps: {
      title: 'د کارونې شرایط',
      lastUpdated: 'وروستی تازه کول: جنوري 2027',
      intro:
        'Ummah Flow ته ښه راغلاست. زموږ پلیټفارم ته په لاسرسي یا د هغه په کارولو سره، تاسو د دې شرایطو پابندي منئ. مهرباني وکړئ په دقت سره یې ولولئ.',

      operator: 'چلوونکی',
      operatorText: `Ummah Flow د ${ltr(name)} لخوا د یو شخصي فرد په توګه چلول کېږي، ${ltr(LEGAL_ADDRESS_LINE)}، آلمان. بشپړ معلومات د حقوقي معلوماتو په پاڼه کې دي.`,

      halal: 'د حلال معلومات',
      halalText:
        'Ummah Flow یو لارښود دی. د لیستونو د حلال حالت، سندونه او نور جزئیات له خدمت وړاندې کوونکو، کاروونکو او عامه سرچینو څخه راځي. موږ دا نه تصدیقوو، نه یې معاینه کوو او نه یې تضمینوو چې کوم خدمت وړاندې کوونکی، محصول یا خواړه حلال دي. مخکې له دې چې پرې باور وکړئ، له خدمت وړاندې کوونکي یا د تصدیق ادارې سره یې وګورئ.',

      report: 'د غیرقانوني یا ناسمې منځپانګې راپور ورکول',
      reportText: `هغه ننوتي کاروونکي چې برېښنالیک یې تایید شوی او حساب یې لږ تر لږه 7 ورځې زوړ وي، کولی شي د یوه لیست په پاڼه کې د "د دې لیست راپور ورکړئ" تڼۍ سره د هغه راپور ورکړي. هر څوک، که ننوتی وي که نه، کولی شي په برېښنالیک هم راپور ورکړي. د غیرقانوني یا ناسمې منځپانګې د راپور لپاره، په شمول د ناسمو حلال معلوماتو، د پاڼې له لینک او دلیل سره ${ltr(email)} ته برېښنالیک ولیکئ. موږ هر راپور ګورو او هغه منځپانګه لرې کوو یا سموو چې غیرقانوني وي یا دا شرایط ماتوي.`,

      acceptance: 'د شرایطو منل',
      acceptanceText:
        'د حساب په جوړولو، Ummah Flow ته په لاسرسي یا د هغه په کارولو سره، تاسو منئ چې دا شرایط او زموږ د محرمیت تګلاره مو لوستې، پوه شوي یاست او د هغو پابندي منئ. که موافق نه یاست، مهرباني وکړئ زموږ خدمات مه کاروئ.',

      ageRequirement: 'د عمر شرط',
      ageRequirementText:
        'د Ummah Flow د کارولو لپاره باید لږ تر لږه 16 کلن یاست. زموږ د خدماتو په کارولو سره تاسو تاییدوئ چې لږ تر لږه 16 کلن یاست. که له 16 کلونو کم یاست، زموږ خدمات نه شئ کارولی.',

      account: 'د حساب مسؤلیتونه',
      accountText: 'کله چې حساب جوړوئ، تاسو منئ چې:',
      accountList:
        '• سم، تازه او بشپړ معلومات ورکړئ\n• د اړتیا په صورت کې خپل معلومات تازه وساتئ\n• خپل پټنوم خوندي او پټ وساتئ\n• موږ ته د هر غیرمجاز کارونې په اړه سمدستي خبر راکړئ\n• ستاسو د حساب لاندې د ټولو فعالیتونو مسؤل یاست',

      acceptableUse: 'د منلو وړ کارونې تګلاره',
      acceptableUseText:
        'تاسو منئ چې Ummah Flow یوازې د قانوني موخو لپاره او د اسلامي ارزښتونو سره سم وکاروئ. تاسو منئ چې دا کارونه به نه کوئ:',
      acceptableUseList:
        '• غلط، ګمراه کوونکي یا درغلي معلومات خپرول\n• د هر نافذ قانون یا مقرراتو سرغړونه\n• د فکري ملکیت د حقونو سرغړونه\n• نورو کاروونکو ځورول، ورسره بد چلند یا ورته زیان رسول\n• حرامه (په اسلام کې منع شوې) منځپانګه خپرول\n• پلیټفارم ته د لاسرسي لپاره د اتوماتیک سیسټمونو کارول\n• د پلیټفارم په امنیت یا فعالیت کې لاسوهنه',

      content: 'د کاروونکي منځپانګه',
      contentText:
        'هغه منځپانګه چې تاسو یې په Ummah Flow کې جوړوئ او شریکوئ، ملکیت یې ستاسو پاتې کېږي. د منځپانګې په خپرولو سره تاسو موږ ته دا جواز راکوئ چې:',
      contentList:
        '• ستاسو منځپانګه په پلیټفارم کې وښیو او ووېشو\n• ستاسو منځپانګه د خپلو خدماتو د وړاندې کولو او ښه کولو لپاره وکاروو\n• ستاسو منځپانګه وساتو او بیک اپ یې واخلو\n\nد خپلې منځپانګې یوازې تاسو مسؤل یاست او باید ډاډ ترلاسه کړئ چې د دې شرایطو سره سمون لري.',

      intellectualProperty: 'فکري ملکیت',
      intellectualPropertyText:
        'Ummah Flow او د هغه اصلي منځپانګه، ځانګړتیاوې او فعالیت د چلوونکي ملکیت دي او د نړیوالو کاپي رایټ، سوداګریزې نښې او نورو فکري ملکیت قوانینو لخوا خوندي دي. زموږ له لیکلي اجازې پرته تاسو نشئ کولی کاپي، وېش یا ترې اخیستل شوي کارونه جوړ کړئ.',

      termination: 'د حساب پای ته رسول',
      terminationText: 'موږ حق لرو چې ستاسو حساب وځنډوو یا یې پای ته ورسوو که تاسو:',
      terminationList:
        '• دا شرایط ماتوئ\n• په درغلۍ یا غیرقانوني فعالیت کې ښکیل یاست\n• له نورو کاروونکو سره بد چلند کوئ یا ورته زیان رسوئ\n• منع شوې منځپانګه خپروئ\n\nتاسو کولی شئ هر وخت د پروفایل له تنظیماتو څخه خپل حساب ړنګ کړئ. د حساب ړنګول دایمي دي او بیرته نه راګرځي.',

      liability: 'د مسؤلیت محدودیت',
      liabilityText:
        'Ummah Flow پرته له کوم تضمین څخه "لکه څنګه چې دی" وړاندې کېږي. موږ تضمین نه کوو چې پلیټفارم به بې ځنډه، خوندي یا له تېروتنو پاک وي. د قانون تر اجازې حده، موږ د پلیټفارم له کارولو څخه راپیدا شوي هر غیرمستقیم، تصادفي یا پایلوي زیان مسؤل نه یو.',

      changes: 'په شرایطو کې بدلونونه',
      changesText:
        'موږ کېدای شي وخت ناوخت دا شرایط تازه کړو. د مهمو بدلونونو په اړه به تاسو ته د برېښنالیک یا پلیټفارم له لارې خبر درکړو. له بدلونونو وروسته زموږ د خدماتو کارول د نویو شرایطو منل دي. د "وروستی تازه کول" نېټه ښيي چې دا شرایط وروستی ځل کله بدل شوي.',

      governingLaw: 'حاکم قانون',
      governingLawText:
        'دا شرایط د آلمان او اروپايي اتحادیې د قوانینو تابع دي. هره شخړه به د آلمان په محکمو کې حل کېږي.',

      contact: 'اړیکه',
      contactText: `د دې شرایطو په اړه د پوښتنو لپاره ${ltr(email)} ته اړیکه ونیسئ.`,
    },
  };

  const langContent = content[language] || content.en;

  return (
    <ScrollablePageLayout>
      {/* Phone only: on desktop it is in the footer (DesktopFooter, #1147). */}
      <PageHeader
        className={cn('md:z-[100] [&>div]:md:max-w-full [&>div]:md:px-0')}
        customContent={
          langContent.shortTitle ? (
            // Same h1 as PageHeader's default title; only the phone text is shortened.
            <h1 className="flex-1 font-inter-tight text-xl font-semibold text-content-heading">
              <abbr className="no-underline md:hidden" title={langContent.title}>
                {langContent.shortTitle}
              </abbr>
              <span className="hidden md:inline">{langContent.title}</span>
            </h1>
          ) : undefined
        }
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
              {langContent.operator}
            </h2>
            <p className="mb-6 text-base leading-6 text-content">{langContent.operatorText}</p>

            <h2 className="mb-4 mt-8 text-lg font-semibold text-content-heading">
              {langContent.acceptance}
            </h2>
            <p className="mb-6 text-base leading-6 text-content">{langContent.acceptanceText}</p>

            <h2 className="mb-4 mt-8 text-lg font-semibold text-content-heading">
              {langContent.ageRequirement}
            </h2>
            <p className="mb-6 text-base leading-6 text-content">
              {langContent.ageRequirementText}
            </p>

            <h2 className="mb-4 mt-8 text-lg font-semibold text-content-heading">
              {langContent.account}
            </h2>
            <p className="mb-4 text-base leading-6 text-content">{langContent.accountText}</p>
            <ul className="mb-6 list-inside list-disc space-y-2 rounded-lg bg-neutral-muted p-4 text-base text-content">
              {renderList(langContent.accountList)}
            </ul>

            <h2 className="mb-4 mt-8 text-lg font-semibold text-content-heading">
              {langContent.acceptableUse}
            </h2>
            <p className="mb-4 text-base leading-6 text-content">{langContent.acceptableUseText}</p>
            <ul className="mb-6 list-inside list-disc space-y-2 rounded-lg bg-neutral-muted p-4 text-base text-content">
              {renderList(langContent.acceptableUseList)}
            </ul>

            <h2 className="mb-4 mt-8 text-lg font-semibold text-content-heading">
              {langContent.halal}
            </h2>
            <p className="mb-6 text-base leading-6 text-content">{langContent.halalText}</p>

            <h2 className="mb-4 mt-8 text-lg font-semibold text-content-heading">
              {langContent.content}
            </h2>
            <p className="mb-4 text-base leading-6 text-content">{langContent.contentText}</p>
            <ul className="mb-6 list-inside list-disc space-y-2 rounded-lg bg-neutral-muted p-4 text-base text-content">
              {renderList(langContent.contentList)}
            </ul>

            <h2 className="mb-4 mt-8 text-lg font-semibold text-content-heading">
              {langContent.report}
            </h2>
            <p className="mb-6 text-base leading-6 text-content">{langContent.reportText}</p>

            <h2 className="mb-4 mt-8 text-lg font-semibold text-content-heading">
              {langContent.intellectualProperty}
            </h2>
            <p className="mb-6 text-base leading-6 text-content">
              {langContent.intellectualPropertyText}
            </p>

            <h2 className="mb-4 mt-8 text-lg font-semibold text-content-heading">
              {langContent.termination}
            </h2>
            <p className="mb-4 text-base leading-6 text-content">{langContent.terminationText}</p>
            <ul className="mb-6 list-inside list-disc space-y-2 rounded-lg bg-neutral-muted p-4 text-base text-content">
              {renderList(langContent.terminationList)}
            </ul>

            <h2 className="mb-4 mt-8 text-lg font-semibold text-content-heading">
              {langContent.liability}
            </h2>
            <p className="mb-6 text-base leading-6 text-content">{langContent.liabilityText}</p>

            <h2 className="mb-4 mt-8 text-lg font-semibold text-content-heading">
              {langContent.changes}
            </h2>
            <p className="mb-6 text-base leading-6 text-content">{langContent.changesText}</p>

            <h2 className="mb-4 mt-8 text-lg font-semibold text-content-heading">
              {langContent.governingLaw}
            </h2>
            <p className="mb-6 text-base leading-6 text-content">{langContent.governingLawText}</p>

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
