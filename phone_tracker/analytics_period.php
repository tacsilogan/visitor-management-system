<?php

/**
 * Resolves a report period to its start and end. "last" is last month; "dates" is from $from to $to
 * ("2026-12-01"), both days included and never after now. Anything unknown means this month.
 * Call date_default_timezone_set() before this so the boundaries match the local clock.
 *
 * @return array{0: string, 1: DateTimeImmutable, 2: DateTimeImmutable} period, start, end
 */
function analytics_period_range(string $requested, string $from = "", string $to = "", ?DateTimeImmutable $now = null): array
{
    $now = $now ?? new DateTimeImmutable("now");
    $period = strtolower(trim($requested));
    if ($period === "dates") {
        $first = analytics_date($from);
        $last = analytics_date($to);
        if ($first && $last && $first <= $last && $first <= $now) {
            return ["dates", $first, min($last->setTime(23, 59, 59), $now)];
        }
    }
    switch ($period) {
        case "today":
            return [$period, $now->setTime(0, 0, 0), $now];
        case "week":
            return [$period, $now->modify("monday this week")->setTime(0, 0, 0), $now];
        case "last":
            $start = $now->modify("first day of last month")->setTime(0, 0, 0);
            return [$period, $start, $start->modify("last day of this month")->setTime(23, 59, 59)];
        case "quarter":
            $quarterMonth = ((int) floor(((int) $now->format("n") - 1) / 3) * 3) + 1;
            return [$period, $now->setDate((int) $now->format("Y"), $quarterMonth, 1)->setTime(0, 0, 0), $now];
        default:
            return ["month", $now->modify("first day of this month")->setTime(0, 0, 0), $now];
    }
}

/** "2026-12-01" as that day at midnight, or null when it isn't a real date. */
function analytics_date(string $value): ?DateTimeImmutable
{
    $value = trim($value);
    $date = DateTimeImmutable::createFromFormat("!Y-m-d", $value);
    return $date && $date->format("Y-m-d") === $value ? $date : null;
}
