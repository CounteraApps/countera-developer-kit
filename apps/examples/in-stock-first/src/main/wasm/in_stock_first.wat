;; In Stock First — sample recommendations function (tier 4). Shows the candidates the store has in stock first,
;; keeping the store's order otherwise. Contract: com.oms.apps.sdk.RecommendationFunctionProvider.
;; Walks the JSON string-aware (quotes, escapes, braces inside names are skipped), so product names cannot confuse it.
(module
  (memory (export "memory") 4)
  (global $heap (mut i32) (i32.const 65536))

  (data (i32.const 16) "\"candidates\":")   ;; 13
  (data (i32.const 32) "\"sku\":\"")         ;; 7
  (data (i32.const 48) "\"inStock\":true")   ;; 14
  (data (i32.const 64) "{\"skus\":[")        ;; 9

  (func (export "alloc") (param $n i32) (result i32) global.get $heap)

  ;; first index in [from, end) where key matches outside a string, or -1
  (func $find (param $from i32) (param $end i32) (param $key i32) (param $klen i32) (result i32)
    (local $i i32) (local $j i32) (local $c i32) (local $str i32)
    (local.set $i (local.get $from))
    (block $none
      (loop $scan
        (br_if $none (i32.gt_s (i32.add (local.get $i) (local.get $klen)) (local.get $end)))
        (local.set $c (i32.load8_u (local.get $i)))
        (if (local.get $str)
          (then
            (if (i32.eq (local.get $c) (i32.const 92)) (then (local.set $i (i32.add (local.get $i) (i32.const 2))) (br $scan)))
            (if (i32.eq (local.get $c) (i32.const 34)) (then (local.set $str (i32.const 0))))
            (local.set $i (i32.add (local.get $i) (i32.const 1)))
            (br $scan)))
        ;; outside a string: try the key here (keys start with a quote)
        (local.set $j (i32.const 0))
        (block $miss
          (loop $cmp
            (br_if $miss (i32.ne (i32.load8_u (i32.add (local.get $i) (local.get $j)))
                                 (i32.load8_u (i32.add (local.get $key) (local.get $j)))))
            (local.set $j (i32.add (local.get $j) (i32.const 1)))
            (if (i32.eq (local.get $j) (local.get $klen)) (then (return (local.get $i))))
            (br $cmp)))
        (if (i32.eq (local.get $c) (i32.const 34)) (then (local.set $str (i32.const 1))))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $scan)))
    (i32.const -1))

  ;; index just past the value that starts at p ({…} or […]), string-aware; end if unbalanced
  (func $skipValue (param $p i32) (param $end i32) (result i32)
    (local $depth i32) (local $c i32) (local $str i32)
    (block $done
      (loop $walk
        (br_if $done (i32.ge_u (local.get $p) (local.get $end)))
        (local.set $c (i32.load8_u (local.get $p)))
        (local.set $p (i32.add (local.get $p) (i32.const 1)))
        (if (local.get $str)
          (then
            (if (i32.eq (local.get $c) (i32.const 92)) (then (local.set $p (i32.add (local.get $p) (i32.const 1)))))
            (if (i32.eq (local.get $c) (i32.const 34)) (then (local.set $str (i32.const 0))))
            (br $walk)))
        (if (i32.eq (local.get $c) (i32.const 34)) (then (local.set $str (i32.const 1)) (br $walk)))
        (if (i32.or (i32.eq (local.get $c) (i32.const 123)) (i32.eq (local.get $c) (i32.const 91)))
          (then (local.set $depth (i32.add (local.get $depth) (i32.const 1))) (br $walk)))
        (if (i32.or (i32.eq (local.get $c) (i32.const 125)) (i32.eq (local.get $c) (i32.const 93)))
          (then
            (local.set $depth (i32.sub (local.get $depth) (i32.const 1)))
            (br_if $done (i32.le_s (local.get $depth) (i32.const 0)))))
        (br $walk)))
    (local.get $p))

  ;; emit the sku of each candidate object in [a, b) whose inStock == want; returns the new output end
  (func $emit (param $a i32) (param $b i32) (param $want i32) (param $o i32) (param $firstPtr i32) (result i32)
    (local $p i32) (local $c i32) (local $q i32) (local $s i32) (local $obj i32) (local $k i32) (local $has i32)
    (local.set $p (local.get $a))
    (block $done
      (loop $each
        ;; next object start
        (block $found (loop $seek
          (br_if $done (i32.ge_u (local.get $p) (local.get $b)))
          (br_if $found (i32.eq (i32.load8_u (local.get $p)) (i32.const 123)))
          (local.set $p (i32.add (local.get $p) (i32.const 1)))
          (br $seek)))
        (local.set $obj (call $skipValue (local.get $p) (local.get $b)))
        (local.set $has (i32.ge_s (call $find (local.get $p) (local.get $obj) (i32.const 48) (i32.const 14)) (i32.const 0)))
        (local.set $s (call $find (local.get $p) (local.get $obj) (i32.const 32) (i32.const 7)))
        (if (i32.and (i32.eq (local.get $has) (local.get $want)) (i32.ge_s (local.get $s) (i32.const 0)))
          (then
            (local.set $s (i32.add (local.get $s) (i32.const 7)))
            (local.set $q (local.get $s))
            (block $closed (loop $toq
              (br_if $closed (i32.ge_u (local.get $q) (local.get $obj)))
              (local.set $c (i32.load8_u (local.get $q)))
              (br_if $closed (i32.eq (local.get $c) (i32.const 34)))
              (local.set $q (i32.add (local.get $q) (i32.const 1)))
              (br $toq)))
            ;; skus with no escapes only, and the output stays inside its area
            (if (i32.and (i32.lt_u (local.get $q) (local.get $obj))
                         (i32.lt_u (i32.add (local.get $o) (i32.sub (local.get $q) (local.get $s))) (i32.const 60000)))
              (then
                (if (i32.eqz (i32.load8_u (local.get $firstPtr)))
                  (then (i32.store8 (local.get $o) (i32.const 44)) (local.set $o (i32.add (local.get $o) (i32.const 1)))))
                (i32.store8 (local.get $firstPtr) (i32.const 0))
                (i32.store8 (local.get $o) (i32.const 34))
                (local.set $o (i32.add (local.get $o) (i32.const 1)))
                (local.set $k (local.get $s))
                (block $c2 (loop $copy
                  (br_if $c2 (i32.ge_u (local.get $k) (local.get $q)))
                  (i32.store8 (local.get $o) (i32.load8_u (local.get $k)))
                  (local.set $o (i32.add (local.get $o) (i32.const 1)))
                  (local.set $k (i32.add (local.get $k) (i32.const 1)))
                  (br $copy)))
                (i32.store8 (local.get $o) (i32.const 34))
                (local.set $o (i32.add (local.get $o) (i32.const 1)))))))
        (local.set $p (local.get $obj))
        (br $each)))
    (local.get $o))

  (func (export "run") (param $in i32) (param $len i32) (result i64)
    (local $end i32) (local $p i32) (local $arrEnd i32) (local $o i32) (local $k i32)
    (local.set $end (i32.add (local.get $in) (local.get $len)))
    (local.set $o (i32.const 1024))
    (local.set $k (i32.const 0))
    (loop $hdr
      (i32.store8 (i32.add (local.get $o) (local.get $k)) (i32.load8_u (i32.add (i32.const 64) (local.get $k))))
      (local.set $k (i32.add (local.get $k) (i32.const 1)))
      (br_if $hdr (i32.lt_u (local.get $k) (i32.const 9))))
    (local.set $o (i32.add (local.get $o) (i32.const 9)))
    (i32.store8 (i32.const 8) (i32.const 1))                   ;; "first item" flag
    (local.set $p (call $find (local.get $in) (local.get $end) (i32.const 16) (i32.const 13)))
    (if (i32.ge_s (local.get $p) (i32.const 0))
      (then
        (local.set $p (i32.add (local.get $p) (i32.const 13)))
        (block $arr (loop $ws
          (br_if $arr (i32.ge_u (local.get $p) (local.get $end)))
          (br_if $arr (i32.eq (i32.load8_u (local.get $p)) (i32.const 91)))
          (local.set $p (i32.add (local.get $p) (i32.const 1)))
          (br $ws)))
        (if (i32.lt_u (local.get $p) (local.get $end))
          (then
            (local.set $arrEnd (call $skipValue (local.get $p) (local.get $end)))
            (local.set $p (i32.add (local.get $p) (i32.const 1)))
            (local.set $o (call $emit (local.get $p) (i32.sub (local.get $arrEnd) (i32.const 1)) (i32.const 1) (local.get $o) (i32.const 8)))
            (local.set $o (call $emit (local.get $p) (i32.sub (local.get $arrEnd) (i32.const 1)) (i32.const 0) (local.get $o) (i32.const 8)))))))
    (i32.store8 (local.get $o) (i32.const 93))
    (i32.store8 (i32.add (local.get $o) (i32.const 1)) (i32.const 125))
    (local.set $o (i32.add (local.get $o) (i32.const 2)))
    (i64.or (i64.shl (i64.const 1024) (i64.const 32)) (i64.extend_i32_u (i32.sub (local.get $o) (i32.const 1024))))))
