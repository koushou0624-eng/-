// Supabase の接続先（publishable キーは画面に入れて使う公開用のキー。秘密のキーではない）
window.KJ_CONFIG = {
  supabaseUrl: 'https://bheudvidpcbfrerugnkg.supabase.co',
  lineBotId: '@175azors', // 公式LINE（カイタイ事務 通知）のID
  supabaseKey: 'sb_publishable_g_LOR6wbhJWUp2OqejmINg_EvFdHmaJ',
  // お支払い（Stripe）。Stripe で作った支払いページ（Payment Link）と、解約・カード変更のページのアドレス
  billing: {
    monthlyUrl: 'https://buy.stripe.com/9B64gz4nY7sC4r03Q91B600', // 月払い 3,880円＋税
    yearlyUrl: 'https://buy.stripe.com/cNifZh4nY6oy5v40DX1B601', // 年払い 38,800円＋税
    portalUrl: 'https://billing.stripe.com/p/login/9B64gz4nY7sC4r03Q91B600', // カスタマーポータル（解約・カード変更）
  },
};
