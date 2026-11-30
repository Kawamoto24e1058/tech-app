-- 訂正・調整・繰越のための台帳の種類を追加する
-- （新しい enum の値は同じトランザクション内で使えないため、利用するマイグレーションと分ける）
alter type public.ledger_kind add value if not exists 'income_reversal'; -- 入金の取り消し（入金を減らす）
alter type public.ledger_kind add value if not exists 'adjust_plus';     -- 調整で増やす
alter type public.ledger_kind add value if not exists 'adjust_minus';    -- 調整で減らす
alter type public.ledger_kind add value if not exists 'transfer_in';     -- 繰越で受け入れる
alter type public.ledger_kind add value if not exists 'transfer_out';    -- 繰越で送り出す
