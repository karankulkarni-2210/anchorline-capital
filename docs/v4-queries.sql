-- Waterfall (read-only)
select reason_code, verdict, count(*) from decisions where env='pilot' group by 1,2 order by 3 desc;
select count(*) filter (where adjusted_score is not null) scored, count(*) filter (where verdict='enter') entered from decisions where env='pilot';
-- Source block by distributor/host
select split_part(split_part(e.url,'://',2),'/',1) host, e.source_id, d.policy_id, count(*) from decisions d join events e on e.id=d.event_id where d.env='pilot' and d.reason_code='source_not_allowed' group by 1,2,3 order by 4 desc;
