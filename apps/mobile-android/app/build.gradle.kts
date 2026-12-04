plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "ai.segra.mobile"
    compileSdk = 35
    defaultConfig {
        applicationId = "ai.segra.mobile"
        minSdk = 26
        targetSdk = 35
        versionCode = 501
        versionName = "0.5.1"
    }
    // Release signing is only wired when SEGRA_ANDROID_KEYSTORE is set; otherwise release stays unsigned.
    val releaseKeystore = System.getenv("SEGRA_ANDROID_KEYSTORE")
    if (releaseKeystore != null) {
        signingConfigs {
            create("release") {
                storeFile = file(releaseKeystore)
                storePassword = System.getenv("SEGRA_ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("SEGRA_ANDROID_KEY_ALIAS")
                keyPassword = System.getenv("SEGRA_ANDROID_KEY_PASSWORD")
            }
        }
    }
    buildTypes {
        release {
            if (releaseKeystore != null) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { compose = true; buildConfig = true }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
    // The scanner calls androidx.core (camera permission) but does not ship it.
    implementation("androidx.core:core:1.13.1")
    implementation(platform("androidx.compose:compose-bom:2024.10.01"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("com.mikepenz:multiplatform-markdown-renderer-m3:0.30.0")
    debugImplementation("androidx.compose.ui:ui-tooling")
}
