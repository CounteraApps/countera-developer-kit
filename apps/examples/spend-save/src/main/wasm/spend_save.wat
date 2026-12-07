;; Spend & Save — sample discount function (tier 4). Hand-written WebAssembly text, compiled to
;; src/main/resources/spend_save.wasm (see README). Input/output contract: com.oms.apps.sdk.DiscountFunctionProvider.
;;
;; Rule: when the cart total (after the store's own promotions) reaches settings.minimum, take settings.off off
;; (never more than the total). Defaults: spend $50.00, save $5.00. Numbers are read as cents.
(module
  (memory (export "memory") 2)
  (global $heap (mut i32) (i32.const 4096))

  (data (i32.const 16)  "\"total\":")                         ;; 8
  (data (i32.const 32)  "\"minimum\":")                       ;; 10
  (data (i32.const 48)  "\"off\":")                           ;; 6
  (data (i32.const 64)  "{\"discounts\":[]}")                 ;; 16
  (data (i32.const 96)  "{\"discounts\":[{\"title\":\"Spend $") ;; 31
  (data (i32.const 160) ", save $")                           ;; 8
  (data (i32.const 176) "\",\"amount\":")                      ;; 11
  (data (i32.const 192) "}]}")                                ;; 3

  ;; input goes after the fixed area; one buffer per instance (a fresh instance runs every cart)
  (func (export "alloc") (param $n i32) (result i32)
    global.get $heap)

  ;; index just after the first occurrence of key in [in, in+len), or -1
  (func $find (param $in i32) (param $len i32) (param $key i32) (param $klen i32) (result i32)
    (local $i i32) (local $j i32)
    (block $none
      (loop $scan
        (br_if $none (i32.gt_s (i32.add (local.get $i) (local.get $klen)) (local.get $len)))
        (local.set $j (i32.const 0))
        (block $miss
          (loop $cmp
            (br_if $miss (i32.ne
              (i32.load8_u (i32.add (local.get $in) (i32.add (local.get $i) (local.get $j))))
              (i32.load8_u (i32.add (local.get $key) (local.get $j)))))
            (local.set $j (i32.add (local.get $j) (i32.const 1)))
            (if (i32.eq (local.get $j) (local.get $klen))
              (then (return (i32.add (local.get $in) (i32.add (local.get $i) (local.get $klen))))))
            (br $cmp)))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $scan)))
    (i32.const -1))

  ;; number at p (spaces and a quote skipped) as cents; -1 when there are no digits
  (func $cents (param $p i32) (param $end i32) (result i64)
    (local $c i32) (local $v i64) (local $digits i32) (local $frac i32) (local $dot i32)
    (if (i32.lt_s (local.get $p) (i32.const 0)) (then (return (i64.const -1))))
    (block $start
      (loop $skip
        (br_if $start (i32.ge_u (local.get $p) (local.get $end)))
        (local.set $c (i32.load8_u (local.get $p)))
        (br_if $start (i32.and (i32.ne (local.get $c) (i32.const 32)) (i32.ne (local.get $c) (i32.const 34))))
        (local.set $p (i32.add (local.get $p) (i32.const 1)))
        (br $skip)))
    (block $done
      (loop $read
        (br_if $done (i32.ge_u (local.get $p) (local.get $end)))
        (local.set $c (i32.load8_u (local.get $p)))
        (if (i32.eq (local.get $c) (i32.const 46))
          (then
            (br_if $done (local.get $dot))
            (local.set $dot (i32.const 1))
            (local.set $p (i32.add (local.get $p) (i32.const 1)))
            (br $read)))
        (br_if $done (i32.or (i32.lt_u (local.get $c) (i32.const 48)) (i32.gt_u (local.get $c) (i32.const 57))))
        (br_if $done (i32.gt_u (local.get $digits) (i32.const 9)))
        (if (i32.or (i32.eqz (local.get $dot)) (i32.lt_u (local.get $frac) (i32.const 2)))
          (then
            (local.set $v (i64.add (i64.mul (local.get $v) (i64.const 10)) (i64.extend_i32_u (i32.sub (local.get $c) (i32.const 48)))))
            (local.set $digits (i32.add (local.get $digits) (i32.const 1)))
            (if (local.get $dot) (then (local.set $frac (i32.add (local.get $frac) (i32.const 1)))))))
        (local.set $p (i32.add (local.get $p) (i32.const 1)))
        (br $read)))
    (if (i32.eqz (local.get $digits)) (then (return (i64.const -1))))
    (block $scaled
      (loop $pad
        (br_if $scaled (i32.ge_u (local.get $frac) (i32.const 2)))
        (local.set $v (i64.mul (local.get $v) (i64.const 10)))
        (local.set $frac (i32.add (local.get $frac) (i32.const 1)))
        (br $pad)))
    (local.get $v))

  ;; copy n bytes from src to o; returns o + n
  (func $put (param $o i32) (param $src i32) (param $n i32) (result i32)
    (local $i i32)
    (block $done
      (loop $copy
        (br_if $done (i32.ge_u (local.get $i) (local.get $n)))
        (i32.store8 (i32.add (local.get $o) (local.get $i)) (i32.load8_u (i32.add (local.get $src) (local.get $i))))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $copy)))
    (i32.add (local.get $o) (local.get $n)))

  ;; cents as D.CC at o; returns the end
  (func $money (param $o i32) (param $c i64) (result i32)
    (local $d i64) (local $tmp i32) (local $n i32)
    (local.set $d (i64.div_u (local.get $c) (i64.const 100)))
    (local.set $tmp (i32.const 256))
    (loop $digits
      (i32.store8 (i32.add (local.get $tmp) (local.get $n)) (i32.add (i32.const 48) (i32.wrap_i64 (i64.rem_u (local.get $d) (i64.const 10)))))
      (local.set $n (i32.add (local.get $n) (i32.const 1)))
      (local.set $d (i64.div_u (local.get $d) (i64.const 10)))
      (br_if $digits (i64.ne (local.get $d) (i64.const 0))))
    (block $out
      (loop $rev
        (br_if $out (i32.eqz (local.get $n)))
        (local.set $n (i32.sub (local.get $n) (i32.const 1)))
        (i32.store8 (local.get $o) (i32.load8_u (i32.add (local.get $tmp) (local.get $n))))
        (local.set $o (i32.add (local.get $o) (i32.const 1)))
        (br $rev)))
    (i32.store8 (local.get $o) (i32.const 46))
    (i32.store8 (i32.add (local.get $o) (i32.const 1))
      (i32.add (i32.const 48) (i32.wrap_i64 (i64.div_u (i64.rem_u (local.get $c) (i64.const 100)) (i64.const 10)))))
    (i32.store8 (i32.add (local.get $o) (i32.const 2))
      (i32.add (i32.const 48) (i32.wrap_i64 (i64.rem_u (local.get $c) (i64.const 10)))))
    (i32.add (local.get $o) (i32.const 3)))

  (func (export "run") (param $in i32) (param $len i32) (result i64)
    (local $end i32) (local $total i64) (local $min i64) (local $off i64) (local $o i32)
    (local.set $end (i32.add (local.get $in) (local.get $len)))
    (local.set $total (call $cents (call $find (local.get $in) (local.get $len) (i32.const 16) (i32.const 8)) (local.get $end)))
    (local.set $min (call $cents (call $find (local.get $in) (local.get $len) (i32.const 32) (i32.const 10)) (local.get $end)))
    (local.set $off (call $cents (call $find (local.get $in) (local.get $len) (i32.const 48) (i32.const 6)) (local.get $end)))
    (if (i64.lt_s (local.get $min) (i64.const 0)) (then (local.set $min (i64.const 5000))))
    (if (i64.lt_s (local.get $off) (i64.const 0)) (then (local.set $off (i64.const 500))))
    ;; below the minimum, nothing off, or no total: no discount
    (if (i32.or (i64.lt_s (local.get $total) (local.get $min))
                (i32.or (i64.le_s (local.get $off) (i64.const 0)) (i64.le_s (local.get $total) (i64.const 0))))
      (then (return (i64.or (i64.shl (i64.const 64) (i64.const 32)) (i64.const 16)))))
    (if (i64.gt_s (local.get $off) (local.get $total)) (then (local.set $off (local.get $total))))
    (local.set $o (i32.const 1024))
    (local.set $o (call $put (local.get $o) (i32.const 96) (i32.const 31)))
    (local.set $o (call $money (local.get $o) (local.get $min)))
    (local.set $o (call $put (local.get $o) (i32.const 160) (i32.const 8)))
    (local.set $o (call $money (local.get $o) (local.get $off)))
    (local.set $o (call $put (local.get $o) (i32.const 176) (i32.const 11)))
    (local.set $o (call $money (local.get $o) (local.get $off)))
    (local.set $o (call $put (local.get $o) (i32.const 192) (i32.const 3)))
    (i64.or (i64.shl (i64.const 1024) (i64.const 32)) (i64.extend_i32_u (i32.sub (local.get $o) (i32.const 1024))))))
