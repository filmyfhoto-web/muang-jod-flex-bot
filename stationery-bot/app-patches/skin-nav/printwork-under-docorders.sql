-- NATTA GROUP · เมนู "งานพิมพ์ ไวนิล · ออกแบบ" ไปอยู่ใต้ "คำสั่งซื้อเพื่อจัดทำเอกสาร" (โมดูล skin · เมนูด้านข้าง)
--
-- ทำอย่างเดียว: เพิ่มบรรทัด L.push ของ printwork ต่อท้ายบรรทัด docorders ในโค้ดโมดูล skin
-- · ไม่แก้เส้นทาง (ROUTES) ไม่แก้โมดูลอื่น และไม่แก้ข้อมูลใด ๆ
-- · ตรวจก่อนแก้: ต้องมีบรรทัด docorders อยู่ "ครั้งเดียว" และยังไม่มี printwork ใน L · ไม่ตรงตามนี้ = ไม่แก้อะไรเลย
-- · รันซ้ำได้ · ย้อนกลับ: printwork-under-docorders.reverse.sql
-- · ผลที่ควรเห็น: เมนู "งานพิมพ์ ไวนิล · ออกแบบ" อยู่ถัดจาก "คำสั่งซื้อเพื่อจัดทำเอกสาร" ทันที (ไม่ไปอยู่ใต้ "อื่น ๆ" ท้ายเมนู)

update app_modules
   set code = replace(
         code,
         $old$L.push({k:'docorders',r:'docorders',t:'คำสั่งซื้อเพื่อจัดทำเอกสาร',sub:'สั่งจัดทำเอกสาร · แยกจากงานร้าน',ic:'file'})$old$,
         $old$L.push({k:'docorders',r:'docorders',t:'คำสั่งซื้อเพื่อจัดทำเอกสาร',sub:'สั่งจัดทำเอกสาร · แยกจากงานร้าน',ic:'file'})
    L.push({k:'printwork',r:'printwork',t:'งานพิมพ์ ไวนิล · ออกแบบ',ic:'list'})$old$),
       updated_at = now()
 where name = 'skin'
   and position($x$L.push({k:'printwork'$x$ in code) = 0
   and (length(code) - length(replace(code, $old$L.push({k:'docorders',r:'docorders',t:'คำสั่งซื้อเพื่อจัดทำเอกสาร',sub:'สั่งจัดทำเอกสาร · แยกจากงานร้าน',ic:'file'})$old$, ''))) / length($old$L.push({k:'docorders',r:'docorders',t:'คำสั่งซื้อเพื่อจัดทำเอกสาร',sub:'สั่งจัดทำเอกสาร · แยกจากงานร้าน',ic:'file'})$old$) = 1;
