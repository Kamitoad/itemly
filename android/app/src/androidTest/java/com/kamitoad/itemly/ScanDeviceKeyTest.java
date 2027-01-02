package com.kamitoad.itemly;

import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.util.Base64;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.UUID;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class ScanDeviceKeyTest {
    @Test
    public void keyPersistsAcrossHandlesAndLossRequiresNewEnrollment() throws Exception {
        String id = "test-" + UUID.randomUUID();
        ScanDeviceKey key = new ScanDeviceKey(id);
        byte[] message = "itemly-simulation-v1".getBytes(StandardCharsets.UTF_8);
        try {
            byte[] spki = Base64.decode(key.enroll(), Base64.URL_SAFE);
            Signature verifier = Signature.getInstance("SHA256withECDSA");
            verifier.initVerify(KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(spki)));
            verifier.update(message);
            String signature = new ScanDeviceKey(id).sign(message);
            assertTrue(verifier.verify(Base64.decode(signature, Base64.URL_SAFE)));
        } finally {
            key.forget();
        }
        try {
            new ScanDeviceKey(id).sign(message);
            fail("Missing key must require pairing");
        } catch (GeneralSecurityException expected) {
            // No automatic key generation after loss.
        }
    }
}
