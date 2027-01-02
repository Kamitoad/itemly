package com.kamitoad.itemly;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.io.IOException;
import java.security.GeneralSecurityException;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;

/** Native only. No Capacitor bridge or export of key material to the WebView. */
final class ScanDeviceKey {
    private static final String STORE = "AndroidKeyStore";
    private static final int URL = Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP;
    private final String alias;
    private final KeyStore store;

    ScanDeviceKey(String pairingId) throws GeneralSecurityException, IOException {
        alias = "itemly.scan.v1." + pairingId;
        store = KeyStore.getInstance(STORE);
        store.load(null);
    }

    // Only the explicit pairing flow may create a key. Reinstall or key loss
    // must never silently substitute another key for a registered device.
    String enroll() throws GeneralSecurityException {
        if (store.containsAlias(alias)) throw new GeneralSecurityException("Already paired");
        KeyPairGenerator generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, STORE);
        generator.initialize(new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
            .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256)
            .build());
        return Base64.encodeToString(generator.generateKeyPair().getPublic().getEncoded(), URL);
    }

    String sign(byte[] canonicalRequest) throws GeneralSecurityException {
        PrivateKey key = (PrivateKey) store.getKey(alias, null);
        if (key == null || key.getEncoded() != null) throw new GeneralSecurityException("Pair again");
        Signature signer = Signature.getInstance("SHA256withECDSA");
        signer.initSign(key);
        signer.update(canonicalRequest);
        return Base64.encodeToString(signer.sign(), URL);
    }

    void forget() throws GeneralSecurityException {
        store.deleteEntry(alias);
    }
}
