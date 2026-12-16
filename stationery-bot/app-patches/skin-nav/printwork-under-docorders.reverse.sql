-- ย้อน printwork-under-docorders.sql: ลบบรรทัด L.push ของ printwork ออก (เมนูกลับไปเหมือนเดิม)
-- · ทำเฉพาะเมื่อบรรทัดนี้อยู่ "ครั้งเดียว" เท่านั้น · ไม่แตะบรรทัดอื่นในโค้ด

update app_modules
   set code = replace(code, $x$
    L.push({k:'printwork',r:'printwork',t:'งานพิมพ์ ไวนิล · ออกแบบ',ic:'list'})$x$, ''),
       updated_at = now()
 where name = 'skin'
   and (length(code) - length(replace(code, $x$
    L.push({k:'printwork',r:'printwork',t:'งานพิมพ์ ไวนิล · ออกแบบ',ic:'list'})$x$, ''))) / length($x$
    L.push({k:'printwork',r:'printwork',t:'งานพิมพ์ ไวนิล · ออกแบบ',ic:'list'})$x$) = 1;
