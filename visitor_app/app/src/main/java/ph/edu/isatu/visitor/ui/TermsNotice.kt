package ph.edu.isatu.visitor.ui

/**
 * The Terms and Privacy Notice, as visitors read it. Change BuildConfig.CONSENT_VERSION
 * (app/build.gradle.kts) when it changes in an important way: everyone is then asked to agree again.
 *
 * It describes what the system really does, so it has to follow these settings on the server:
 * pass valid from 30 minutes before the visit, location sent every 15 seconds
 * (location_upload_interval_seconds), location kept 90 days (location_retention_days), 25 m
 * margin at the campus boundary and about 5 minutes outside to end a visit (presence_service.php),
 * a walk-in's time kept 15 minutes, and walk-in off for 7 days after 3 that weren't used in 7 days
 * (walk_in_service.php), what every office sees of who is inside (visit_inside_for_office(),
 * one_visit_service.php), sign-in attempts kept 90 days (AUTH_ATTEMPT_RETENTION_DAYS), and visits,
 * activity records and unused accounts kept 1 year and a walk-in's phone 7 days
 * (record_retention_service.php).
 *
 * In the text, **this** is bold, and [[this]] is a blank waiting for ISATU's answer, which shows
 * highlighted so nobody takes it for the approved wording.
 */
object TermsNotice {
    const val TITLE = "Terms and Privacy Notice"
    /** Ends a visitor's agreement, so the one box names location sharing too. */
    const val LOCATION_PART = ", including sharing my location during my visits."
    /** The last words in the box, since Version 5: the server keeps which version each visitor agreed to. */
    const val AGE_PART = "I am 18 or older, or my parent or guardian agrees for me."

    /**
     * When Version 7 takes effect: the day app 0.17.0 is published on the website (ONE_VISIT.md).
     * Set it to that day when building the release.
     */
    const val EFFECTIVE_DATE = "January 4, 2027"

    /** "What changed" on the agree-again screen: each change, and the part of the notice it is in. */
    val WHAT_CHANGED: List<Pair<String, String>> = listOf(
        "One pass covers every office you visit that day. You, an office, or a guard can add one while you're inside." to "Your pass · Your visit",
        "Every office can see who is on campus: your name, visit number, time in, and how many are with you." to "Who can see it",
        "A walk-in keeps a time for 15 minutes. After 3 unused ones in 7 days, walk-in is off for a week." to "Walk-ins",
    )

    val BLOCKS: List<NoticeBlock> = listOf(
        NoticeBlock.Fine("ISATU Visits app. Version 7, effective $EFFECTIVE_DATE."),
        NoticeBlock.Summary(
            "In short",
            listOf(
                "ISATU uses your details to handle your visits and keep the campus safe.",
                "Your location is shared only from when a guard checks you in until your visit ends, and you can stop sharing at any time.",
                "ISATU doesn't sell your information or use it for advertising.",
                "You can see and correct your details in the app, and delete your account there at any time.",
            ),
        ),

        NoticeBlock.Part("Terms of use"),
        NoticeBlock.Heading("Your account"),
        NoticeBlock.Paragraph(
            "Use your real name and correct contact details, and keep your password private. " +
                "If you are under 18, a parent or guardian must agree for you.",
        ),
        NoticeBlock.Heading("Your pass"),
        NoticeBlock.Paragraph(
            "Your pass is for you and the people you add to your visit. Show it to the guard with a valid ID; " +
                "each adult with you shows one too, and the guard checks that the names match. It works from " +
                "30 minutes before your visit until the visit's scheduled end. One scan covers every office you " +
                "visit that day.",
        ),
        NoticeBlock.Heading("People with you"),
        NoticeBlock.Paragraph(
            "If you add people to your visit, tell them first that ISATU keeps their names with your visit. " +
                "Add someone under 18 only if their parent or guardian agrees. They follow the same campus rules as you.",
        ),
        NoticeBlock.Heading("Your visit"),
        NoticeBlock.Paragraph(
            "An appointment needs the approval of the office you are visiting, which may decline it or " +
                "suggest another time. While you are inside, you, an office, or a guard can add another office " +
                "to the same visit. Follow university rules and the instructions of guards and staff, and have " +
                "your pass scanned at the gate when you leave.",
        ),
        NoticeBlock.Heading("Walk-ins"),
        NoticeBlock.Paragraph(
            "A walk-in keeps a free time of the office for 15 minutes, until a guard scans your pass. After " +
                "that, or when the office is full, you may have to wait. If 3 of your walk-ins in 7 days are " +
                "never used, walk-in is off for 7 days. You can still book.",
        ),
        NoticeBlock.Heading("Directions"),
        NoticeBlock.Paragraph(
            "The map, voice directions, and steps inside buildings are a guide, and GPS can be off. Watch " +
                "where you are going, and ask a guard or staff member if you are unsure.",
        ),
        NoticeBlock.Heading("Misuse"),
        NoticeBlock.Paragraph(
            "ISATU may refuse you entry or suspend your account if you give false details, share or copy a " +
                "pass, or misuse the app.",
        ),
        NoticeBlock.Heading("Changes"),
        NoticeBlock.Paragraph(
            "If this notice changes in an important way, the app will ask you to read and agree again. " +
                "Philippine law applies to these terms.",
        ),

        NoticeBlock.Part("Privacy notice"),
        NoticeBlock.Paragraph(
            "Iloilo Science and Technology University (ISATU) is responsible for your information under the " +
                "Data Privacy Act of 2012 (Republic Act 10173).",
        ),
        NoticeBlock.Heading("What we collect"),
        NoticeBlock.Point(
            "**Account:** your name, email, contact number, and password. The password is stored in a " +
                "scrambled form that nobody can read.",
        ),
        NoticeBlock.Point(
            "**Visits:** the offices, the person you want to see, date and time, purpose, subject, and any details " +
                "you or an office add; the names of the people with you, and whether each is 18 or older; the type " +
                "of ID you and each adult with you show the guard (never its number); the gates you pass and when; " +
                "and when you arrive at an office, finish there, or ask for help.",
        ),
        NoticeBlock.Point("**Location:** see the next section."),
        NoticeBlock.Point(
            "**Your phone:** its maker and model, the app version, an ID for this copy of the app, a " +
                "notification token, and its internet (IP) address.",
        ),
        NoticeBlock.Heading("Your location"),
        NoticeBlock.Point(
            "Sharing starts only after a guard scans your pass, and a notification stays on your phone while it is on.",
        ),
        NoticeBlock.Point(
            "While sharing, the app sends your position, its accuracy, and the time about every 15 seconds. " +
                "If you lose signal, it sends saved positions when it reconnects.",
        ),
        NoticeBlock.Point(
            "It stops when your visit ends: when you are checked out at the gate, when you have left campus, " +
                "or at the end of the day. If you go out and come back for a later office, nothing is shared " +
                "in between.",
        ),
        NoticeBlock.Point(
            "Outside the campus boundary, your position isn't saved or shown. We only note the time you " +
                "stepped out, and if you stay out for about 5 minutes, your visit ends, or waits for you if you " +
                "have an office later that day. Positions within 25 meters of the boundary count as inside, " +
                "because GPS can drift.",
        ),
        NoticeBlock.Point("The moment-to-moment position that guides you on the map stays on your phone."),
        NoticeBlock.Point("Only your own phone shares its position. The people with you are not tracked."),
        NoticeBlock.Point(
            "You can tap **Stop sharing my location** at any time. Your visit and directions keep working.",
        ),
        NoticeBlock.Heading("Why we use it"),
        NoticeBlock.Point("To run your account and visits: requests, passes, check-in, and check-out."),
        NoticeBlock.Point("To guide you on campus and tell the office when you arrive or need help."),
        NoticeBlock.Point("To keep the campus safe: guards can see where visitors are and how long they have stayed."),
        NoticeBlock.Point("To send you visit updates as notifications, and codes by email for signing up and for a new password."),
        NoticeBlock.Point("To keep office times open for everyone: we count unused walk-ins, by account and by phone."),
        NoticeBlock.Point("To keep records, prepare visitor reports, and look into misuse."),

        NoticeBlock.Heading("Who can see it"),
        NoticeBlock.Point(
            "**The office you are visiting:** your name, email, contact number, visit details (including the " +
                "names of the people with you), and when you arrive or ask for help. Offices can't see your " +
                "position on a map.",
        ),
        NoticeBlock.Point(
            "**Every office, while you are on campus:** your name, visit number, the time you came in, and how " +
                "many people are with you, so any office can receive you. Not your contact details, and not " +
                "where you are.",
        ),
        NoticeBlock.Point(
            "**Guards:** your name, contact details, visit details, your position on campus, and the path you walked.",
        ),
        NoticeBlock.Point(
            "**Administrators:** your account, your visit records, activity records, and reports they can " +
                "download, which can list visits by name. They can't see your position on a map. The reports " +
                "show the paths visitors walked, without names.",
        ),
        NoticeBlock.Paragraph("Apart from the services below, we share your information only when the law requires it."),
        NoticeBlock.Heading("Services that help run the app"),
        NoticeBlock.Paragraph("Your information may be handled outside the Philippines by:"),
        NoticeBlock.Point("**Railway,** which hosts the system and its database in Singapore."),
        NoticeBlock.Point(
            "**Google,** whose Firebase delivers notifications and whose Play services work out your phone's position.",
        ),
        NoticeBlock.Point("**Brevo,** which delivers the codes we email you, for signing up and for a new password."),
        NoticeBlock.Point("**OpenFreeMap,** which supplies the map and can see your internet address and the area you view."),
        NoticeBlock.Heading("How long we keep it"),
        NoticeBlock.Point("**Location positions:** 90 days, then deleted automatically."),
        NoticeBlock.Point("**Sign-in attempts:** 90 days."),
        NoticeBlock.Point("**Which phone made a walk-in:** 7 days."),
        NoticeBlock.Point(
            "**Visits (with the names of the people with you), consent records, and activity records:** 1 year " +
                "after the visit or activity, then deleted automatically.",
        ),
        NoticeBlock.Point(
            "**Your account:** deleted right away when you delete it in Profile, or automatically after 1 year " +
                "without use, meaning no sign-in and no visit.",
        ),
        NoticeBlock.Heading("Your rights"),
        NoticeBlock.Paragraph(
            "You can ask to see your information, correct it, get a copy, object to how it is used, or have " +
                "it blocked or deleted. We may have to keep some records for security or legal reasons. You " +
                "can change your name and contact number yourself in Profile, and delete your account there " +
                "too: bookings that haven't happened yet are cancelled, and records of past visits are kept " +
                "for 1 year for campus security, no longer linked to you, then deleted. For anything else, " +
                "contact us below. You can also complain to the National Privacy Commission (privacy.gov.ph).",
        ),
        NoticeBlock.Heading("Contact"),
        NoticeBlock.Paragraph(
            "Data Protection Officer, Iloilo Science and Technology University. Email: **mail@isatu.edu.ph**",
        ),
    )

    /** The wording ISATU still has to supply or confirm. */
    val blanks: List<String>
        get() = BLOCKS.flatMap(NoticeBlock::texts)
            .flatMap(::noticeSpans)
            .filter { it.style == NoticeStyle.BLANK }
            .map { it.text }
}

sealed interface NoticeBlock {
    /** Small print. */
    data class Fine(val text: String) : NoticeBlock

    /** The summary box at the top. */
    data class Summary(val title: String, val points: List<String>) : NoticeBlock

    /** One of the two main parts. */
    data class Part(val title: String) : NoticeBlock

    data class Heading(val title: String) : NoticeBlock
    data class Paragraph(val text: String) : NoticeBlock
    data class Point(val text: String) : NoticeBlock

    fun texts(): List<String> = when (this) {
        is Fine -> listOf(text)
        is Summary -> listOf(title) + points
        is Part -> listOf(title)
        is Heading -> listOf(title)
        is Paragraph -> listOf(text)
        is Point -> listOf(text)
    }
}

enum class NoticeStyle { PLAIN, BOLD, BLANK }

data class NoticeSpan(val text: String, val style: NoticeStyle)

private val NOTICE_MARKS = Regex("""\*\*(.+?)\*\*|\[\[(.+?)]]""")

/** Splits a line of the notice into its plain, bold, and blank parts. A blank keeps its brackets. */
fun noticeSpans(line: String): List<NoticeSpan> {
    val spans = mutableListOf<NoticeSpan>()
    var position = 0
    NOTICE_MARKS.findAll(line).forEach { mark ->
        if (mark.range.first > position) {
            spans += NoticeSpan(line.substring(position, mark.range.first), NoticeStyle.PLAIN)
        }
        val (bold, blank) = mark.destructured
        spans += if (bold.isNotEmpty()) NoticeSpan(bold, NoticeStyle.BOLD) else NoticeSpan("[$blank]", NoticeStyle.BLANK)
        position = mark.range.last + 1
    }
    if (position < line.length) spans += NoticeSpan(line.substring(position), NoticeStyle.PLAIN)
    return spans
}
