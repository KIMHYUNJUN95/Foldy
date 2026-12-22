import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

// 서명 파일은 저장소 밖에 둔다. 키가 없는 개발 환경에서는 디버그와 미서명 빌드만 만든다.
val signingFile = providers.gradleProperty("kioskSigningFile").orNull?.let { file(it) }
val upload = Properties()
if (signingFile != null) {
    signingFile.inputStream().use { upload.load(it) }
}

android {
    namespace = "com.harutokyo.checkin.kiosk"
    compileSdk = 37

    // 손님이 고른 언어로 화면 안에서 바꾸므로(ui/Theme.kt Localized) 언어별 분할 설치를 끈다 — 4개 언어가 늘 기기에 있어야 한다.
    bundle {
        language {
            enableSplit = false
        }
    }

    defaultConfig {
        applicationId = "com.harutokyo.checkin.kiosk"
        minSdk = 29
        targetSdk = 37
        versionCode = 2
        versionName = "0.1.0"
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    signingConfigs {
        if (signingFile != null) {
            create("upload") {
                storeFile = file(requireNotNull(upload.getProperty("storeFile")))
                storePassword = requireNotNull(upload.getProperty("storePassword"))
                keyAlias = requireNotNull(upload.getProperty("keyAlias"))
                keyPassword = requireNotNull(upload.getProperty("keyPassword"))
            }
        }
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-dev"
            // adb reverse tcp:3100 tcp:3100
            buildConfigField("String", "API_BASE", "\"http://127.0.0.1:3100\"")
        }
        release {
            buildConfigField("String", "API_BASE", "\"https://foldy-checkin.vercel.app\"")
            if (signingFile != null) signingConfig = signingConfigs.getByName("upload")
            isMinifyEnabled = false
            ndk { abiFilters += listOf("arm64-v8a", "x86_64") }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2026.09.00")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.activity:activity-compose:1.13.1")
    implementation("androidx.core:core-ktx:1.20.0")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.11.1")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.11.1")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.13.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
    // 여권 찍기 · MRZ 읽기(16 §1-0 ① ②): CameraX + ML Kit 글자 읽기(기기 안 모델 — 사용료 · 네트워크 없음).
    implementation("androidx.camera:camera-camera2:1.7.0")
    implementation("androidx.camera:camera-lifecycle:1.7.0")
    implementation("androidx.camera:camera-view:1.7.0")
    // 빠른 체크인 — 얼굴 영상 5초(소리 없음).
    implementation("androidx.camera:camera-video:1.7.0")
    implementation("com.google.mlkit:text-recognition:16.0.1")

    // 직원 통화(46) — 손님 카메라 + 마이크를 LiveKit 방에 올리고 직원 음성을 받는다.
    implementation("io.livekit:livekit-android:2.32.0")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.11.0")
}
