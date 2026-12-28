package ph.edu.isatu.visitor

import com.google.gson.reflect.TypeToken
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import ph.edu.isatu.visitor.data.ApiEnvelope
import ph.edu.isatu.visitor.data.BookingOptionsData
import ph.edu.isatu.visitor.data.ChangeVisitRequest
import ph.edu.isatu.visitor.data.OfficeOptionsData
import ph.edu.isatu.visitor.data.OfficesData
import ph.edu.isatu.visitor.data.RunningVisitData
import ph.edu.isatu.visitor.data.WhenChoicesData
import ph.edu.isatu.visitor.data.apiGson
import ph.edu.isatu.visitor.ui.AddOfficeState
import ph.edu.isatu.visitor.ui.runningCard

/** The answers in test/resources/answers were saved from the server, so both sides mean the same names. */
class ServerAnswersTest {
    private inline fun <reified T> answer(name: String): T {
        val json = checkNotNull(javaClass.getResourceAsStream("/answers/$name.json")).bufferedReader().readText()
        return apiGson().fromJson<ApiEnvelope<T>>(json, TypeToken.getParameterized(ApiEnvelope::class.java, T::class.java).type).data!!
    }

    @Test
    fun officesWithTheirPeopleAndWalkIns() {
        val offices = answer<OfficesData>("offices").offices.associateBy { it.code }
        val it = offices.getValue("IT")
        assertEquals("New Site", it.site)
        assertTrue(it.acceptingVisitors)
        assertEquals("open", it.openStatus.state)
        assertEquals("next", it.walkIn.kind)
        assertNull(it.walkIn.blocked)
        val maria = it.people.first { person -> person.name == "Maria Santos" }
        assertEquals("Office Head", maria.position)
        assertEquals(listOf(1, 2, 3, 4, 5), maria.days)
        assertTrue(maria.status.text.isNotBlank())
        assertEquals("away", it.people.first { person -> person.name == "Liza Fernandez" }.status.state)
        assertTrue(offices.getValue("CASHIER").people.isEmpty())
    }

    @Test
    fun theDaysAndTheWalkInOfAnOffice() {
        val options = answer<BookingOptionsData>("booking_options")
        assertEquals("IT", options.officeCode)
        assertEquals("next", options.walkIn.kind)
        assertTrue(options.walkIn.start.orEmpty().isNotBlank())
        assertTrue(options.walkIn.keptUntil.orEmpty().isNotBlank())
        assertFalse(options.walkIn.afterScan)
        assertEquals(3, options.days.size)
        assertTrue(options.days.all { it.date.length == 10 })
    }

    @Test
    fun theVisitNow() {
        val visit = answer<RunningVisitData>("running_visit").visit!!
        assertEquals("CCI IT Office", visit.here?.office?.name)
        assertEquals("Maria Santos", visit.here?.person?.name)
        assertNull(visit.next)
        assertTrue(visit.canAdd)
        assertEquals("You're at the CCI IT Office", runningCard(visit).title)
    }

    @Test
    fun theOfficesAndTimesToAdd() {
        val offices = answer<OfficeOptionsData>("offices_to_add").offices
        assertEquals(3, offices.size)
        assertTrue(offices.all { it.code.isNotBlank() && it.name.isNotBlank() })
        val choices = answer<WhenChoicesData>("when_to_go")
        assertEquals(listOf("go", "wait", "later"), choices.choices.map { it.how })
        assertTrue(choices.choices.all { it.title.isNotBlank() && it.note.isNotBlank() })
        assertEquals(3, choices.laterTimes.size)
        assertEquals("go", AddOfficeState(how = "go").with(choices).how)
    }

    /** What isn't chosen is left out, so the server reads "anyone" and "no set time". */
    @Test
    fun whatIsNotChosenIsNotSent() {
        val json = apiGson().toJson(ChangeVisitRequest(action = "add", officeCode = "CS", how = "wait"))
        assertTrue(json.contains("\"office_code\":\"CS\""))
        assertFalse(json.contains("person_id"))
    }
}
