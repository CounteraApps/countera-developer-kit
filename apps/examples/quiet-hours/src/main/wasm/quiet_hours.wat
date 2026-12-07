;; Quiet Hours — sample pickup-slot function (tier 4). Hides online pickup times that start at or after
;; settings.after (hour, 0–23, store's local time; default 19 = 7 PM). Contract: com.oms.apps.sdk.PickupSlotFunctionProvider.
;; Slot starts are ISO local date-times with offset ("2026-12-05T19:00-08:00"): the hour is characters 11–12.
(module
  (memory (export "memory") 2)
  (global $heap (mut i32) (i32.const 8192))

  (data (i32.const 16) "\"start\":\"")     ;; 9
  (data (i32.const 32) "\"after\":")       ;; 8
  (data (i32.const 48) "{\"hide\":[")      ;; 9
  (data (i32.const 64) "]}")               ;; 2

  (func (export "alloc") (param $n i32) (result i32) global.get $heap)

  ;; first index >= from where key matches, or -1
  (func $find (param $from i32) (param $end i32) (param $key i32) (param $klen i32) (result i32)
    (local $i i32) (local $j i32)
    (local.set $i (local.get $from))
    (block $none
      (loop $scan
        (br_if $none (i32.gt_s (i32.add (local.get $i) (local.get $klen)) (local.get $end)))
        (local.set $j (i32.const 0))
        (block $miss
          (loop $cmp
            (br_if $miss (i32.ne (i32.load8_u (i32.add (local.get $i) (local.get $j)))
                                 (i32.load8_u (i32.add (local.get $key) (local.get $j)))))
            (local.set $j (i32.add (local.get $j) (i32.const 1)))
            (if (i32.eq (local.get $j) (local.get $klen)) (then (return (local.get $i))))
            (br $cmp)))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $scan)))
    (i32.const -1))

  ;; small integer at p (spaces / quote skipped); -1 if none
  (func $int (param $p i32) (param $end i32) (result i32)
    (local $c i32) (local $v i32) (local $n i32)
    (if (i32.lt_s (local.get $p) (i32.const 0)) (then (return (i32.const -1))))
    (block $s (loop $skip
      (br_if $s (i32.ge_u (local.get $p) (local.get $end)))
      (local.set $c (i32.load8_u (local.get $p)))
      (br_if $s (i32.and (i32.ne (local.get $c) (i32.const 32)) (i32.ne (local.get $c) (i32.const 34))))
      (local.set $p (i32.add (local.get $p) (i32.const 1)))
      (br $skip)))
    (block $d (loop $read
      (br_if $d (i32.ge_u (local.get $p) (local.get $end)))
      (local.set $c (i32.load8_u (local.get $p)))
      (br_if $d (i32.or (i32.lt_u (local.get $c) (i32.const 48)) (i32.gt_u (local.get $c) (i32.const 57))))
      (br_if $d (i32.gt_u (local.get $n) (i32.const 3)))
      (local.set $v (i32.add (i32.mul (local.get $v) (i32.const 10)) (i32.sub (local.get $c) (i32.const 48))))
      (local.set $n (i32.add (local.get $n) (i32.const 1)))
      (local.set $p (i32.add (local.get $p) (i32.const 1)))
      (br $read)))
    (if (result i32) (local.get $n) (then (local.get $v)) (else (i32.const -1))))

  (func $digit (param $p i32) (result i32)
    (i32.sub (i32.load8_u (local.get $p)) (i32.const 48)))

  (func (export "run") (param $in i32) (param $len i32) (result i64)
    (local $end i32) (local $after i32) (local $p i32) (local $s i32) (local $q i32)
    (local $hour i32) (local $o i32) (local $first i32) (local $k i32)
    (local.set $end (i32.add (local.get $in) (local.get $len)))
    (local.set $p (call $find (local.get $in) (local.get $end) (i32.const 32) (i32.const 8)))
    (local.set $after (call $int
      (select (i32.add (local.get $p) (i32.const 8)) (i32.const -1) (i32.ge_s (local.get $p) (i32.const 0)))
      (local.get $end)))
    (if (i32.or (i32.lt_s (local.get $after) (i32.const 0)) (i32.gt_s (local.get $after) (i32.const 23)))
      (then (local.set $after (i32.const 19))))
    ;; output at 1024: {"hide":[ ... ]}
    (local.set $o (i32.const 1024))
    (local.set $k (i32.const 0))
    (loop $hdr
      (i32.store8 (i32.add (local.get $o) (local.get $k)) (i32.load8_u (i32.add (i32.const 48) (local.get $k))))
      (local.set $k (i32.add (local.get $k) (i32.const 1)))
      (br_if $hdr (i32.lt_u (local.get $k) (i32.const 9))))
    (local.set $o (i32.add (local.get $o) (i32.const 9)))
    (local.set $first (i32.const 1))
    (local.set $p (local.get $in))
    (block $done
      (loop $each
        (local.set $s (call $find (local.get $p) (local.get $end) (i32.const 16) (i32.const 9)))
        (br_if $done (i32.lt_s (local.get $s) (i32.const 0)))
        (local.set $s (i32.add (local.get $s) (i32.const 9)))          ;; start of the value
        ;; closing quote
        (local.set $q (local.get $s))
        (block $closed (loop $toq
          (br_if $done (i32.ge_u (local.get $q) (local.get $end)))
          (br_if $closed (i32.eq (i32.load8_u (local.get $q)) (i32.const 34)))
          (local.set $q (i32.add (local.get $q) (i32.const 1)))
          (br $toq)))
        (local.set $p (i32.add (local.get $q) (i32.const 1)))
        ;; "YYYY-MM-DDTHH" and the output still fits (< 60 KB): hour = chars 11-12
        (if (i32.and (i32.ge_u (i32.sub (local.get $q) (local.get $s)) (i32.const 13))
                     (i32.lt_u (i32.add (local.get $o) (i32.sub (local.get $q) (local.get $s))) (i32.const 7000)))
          (then
            (local.set $hour (i32.add (i32.mul (call $digit (i32.add (local.get $s) (i32.const 11))) (i32.const 10))
                                      (call $digit (i32.add (local.get $s) (i32.const 12)))))
            (if (i32.ge_s (local.get $hour) (local.get $after))
              (then
                (if (i32.eqz (local.get $first))
                  (then (i32.store8 (local.get $o) (i32.const 44)) (local.set $o (i32.add (local.get $o) (i32.const 1)))))
                (local.set $first (i32.const 0))
                (i32.store8 (local.get $o) (i32.const 34))
                (local.set $o (i32.add (local.get $o) (i32.const 1)))
                (local.set $k (local.get $s))
                (block $c (loop $copy
                  (br_if $c (i32.ge_u (local.get $k) (local.get $q)))
                  (i32.store8 (local.get $o) (i32.load8_u (local.get $k)))
                  (local.set $o (i32.add (local.get $o) (i32.const 1)))
                  (local.set $k (i32.add (local.get $k) (i32.const 1)))
                  (br $copy)))
                (i32.store8 (local.get $o) (i32.const 34))
                (local.set $o (i32.add (local.get $o) (i32.const 1)))))))
        (br $each)))
    (i32.store8 (local.get $o) (i32.const 93))
    (i32.store8 (i32.add (local.get $o) (i32.const 1)) (i32.const 125))
    (local.set $o (i32.add (local.get $o) (i32.const 2)))
    (i64.or (i64.shl (i64.const 1024) (i64.const 32)) (i64.extend_i32_u (i32.sub (local.get $o) (i32.const 1024))))))
